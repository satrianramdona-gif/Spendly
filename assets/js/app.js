import { api, setToken, getToken, clearToken, showLoading, hideLoading } from "./api.js";
import { listenForExpense, parseExpenseSpeech } from "./voice.js";

const $ = id => document.getElementById(id);
const rupiah = n => new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(Number(n||0));
let categories = [], subcategories = [], paymentMethods = [], transactionRows = [];
let reportMode = "month", reportMonth = today().slice(0,7), reportYear = today().slice(0,4), selectedCategoryId = "";

function today() { return new Date().toISOString().slice(0,10); }
function setMessage(id, text, error=false) { $(id).textContent=text; $(id).classList.toggle("error",error); }

function applyTheme() {
  const saved=localStorage.getItem("spendly_theme")||"system";
  const dark=saved==="dark" || (saved==="system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme=dark?"dark":"light";
}
$("themeToggle").addEventListener("click",()=>{
  const current=localStorage.getItem("spendly_theme")||"system";
  localStorage.setItem("spendly_theme",current==="dark"?"light":"dark"); applyTheme();
});
applyTheme();

async function login(pin) {
  const res=await fetch(`${(await import("./config.js")).API_BASE}/api/auth/login`,{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({pin})
  });
  const data=await res.json();
  if(!res.ok||!data.ok) throw new Error(data.error||"LOGIN_FAILED");
  setToken(data.data.token);
}
async function boot() {
  showLoading("Menyiapkan SPENDLY...");
  try {
    if (!getToken()) { showLogin(); return; }
    await api("/api/auth/me");
    await showApp();
  } catch (_) {
    clearToken();
    showLogin();
  } finally {
    hideLoading();
  }
}
function showLogin() { $("loginView").hidden=false; $("appView").hidden=true; }
async function showApp() {
  $("loginView").hidden=true; $("appView").hidden=false;
  $("date").value=today();
  initReportFilters();
  await loadMasters();
  await refreshDashboard();
  await loadTransactions();
}
$("loginForm").addEventListener("submit",async e=>{
  e.preventDefault(); setMessage("loginMessage","Memverifikasi PIN...");
  showLoading("Memverifikasi PIN...");
  try { await login($("pinInput").value); $("pinInput").value=""; await showApp(); }
  catch(err) { setMessage("loginMessage",err.message==="INVALID_PIN"?"PIN tidak sesuai.": "Gagal login: "+err.message,true); }
  finally { hideLoading(); }
});

async function loadMasters() {
  [categories,subcategories,paymentMethods]=await Promise.all([
    api("/api/categories"),api("/api/subcategories"),api("/api/payment-methods")
  ]);
  $("category").innerHTML=categories.map(c=>`<option value="${escapeHtml(c.category_id)}">${escapeHtml(c.category_name)}</option>`).join("");
  $("paymentMethod").innerHTML='<option value="">Tidak ditentukan</option>'+paymentMethods.map(p=>`<option value="${escapeHtml(p.payment_method_id)}">${escapeHtml(p.method_name)}</option>`).join("");
  $("quickCategories").innerHTML=categories.map(c=>`<button type="button" class="quick" data-category="${escapeHtml(c.category_id)}"><span>${iconEmoji(c.icon)}</span>${escapeHtml(c.category_name)}</button>`).join("");
  $("quickCategories").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{$("category").value=b.dataset.category;updateSubcategories();showTab("add");$("amount").focus();}));
  updateSubcategories();
}
function iconEmoji(icon) { return ({coffee:"☕",utensils:"🍜",sandwich:"🍟",bike:"🏍️","map-pin":"🧭","shopping-bag":"🛍️",house:"🏠"})[icon]||"＋"; }
function updateSubcategories() {
  const id=$("category").value;
  const list=subcategories.filter(s=>String(s.category_id||"").trim().toUpperCase()===String(id||"").trim().toUpperCase() && String(s.status||"ACTIVE").trim().toUpperCase()==="ACTIVE");
  $("subcategory").innerHTML='<option value="">Pilih subkategori (opsional)</option>'+list.map(s=>`<option value="${escapeHtml(s.subcategory_id)}">${escapeHtml(s.subcategory_name)}</option>`).join("")+'<option value="__ADD_NEW__">＋ Tambah subkategori baru</option>';
  $("newSubcategoryWrap").hidden=true;
  $("newSubcategoryName").value="";
  setMessage("subcategoryMessage","");
}
$("category").addEventListener("change",updateSubcategories);

$("subcategory").addEventListener("change",()=>{
  const adding=$("subcategory").value==="__ADD_NEW__";
  $("newSubcategoryWrap").hidden=!adding;
  if(adding) $("newSubcategoryName").focus();
});

$("saveSubcategoryButton").addEventListener("click",async()=>{
  const categoryId=$("category").value;
  const name=$("newSubcategoryName").value.trim();
  if(!categoryId) {
    setMessage("subcategoryMessage","Pilih kategori terlebih dahulu.",true);
    return;
  }
  if(!name) {
    setMessage("subcategoryMessage","Nama subkategori wajib diisi.",true);
    $("newSubcategoryName").focus();
    return;
  }

  const button=$("saveSubcategoryButton");
  button.disabled=true;
  button.textContent="Menyimpan...";
  setMessage("subcategoryMessage","Menyimpan subkategori...");

  try {
    const created=await api("/api/subcategories",{
      method:"POST",
      body:{category_id:categoryId,subcategory_name:name}
    });

    const rows=await api("/api/subcategories");
    subcategories=rows;
    updateSubcategories();

    const createdId=created?.subcategory_id || created?.data?.subcategory_id;
    const match=createdId
      ? [...$("subcategory").options].find(option=>option.value===String(createdId))
      : [...$("subcategory").options].find(option=>option.textContent.trim().toLowerCase()===name.toLowerCase());

    if(match) $("subcategory").value=match.value;
    $("newSubcategoryWrap").hidden=true;
    setMessage("formMessage",`Subkategori "${name}" berhasil ditambahkan.`);
  } catch(err) {
    setMessage("subcategoryMessage","Gagal menambahkan subkategori: "+err.message,true);
  } finally {
    button.disabled=false;
    button.textContent="Tambah";
  }
});

$("expenseForm").addEventListener("submit",async e=>{
  e.preventDefault();
  const payload={
    amount:Number($("amount").value),category_id:$("category").value,subcategory_id:$("subcategory").value,
    merchant:$("merchant").value.trim(),payment_method_id:$("paymentMethod").value,
    transaction_date:$("date").value,transaction_time:new Date().toTimeString().slice(0,8),
    note:$("note").value.trim(),input_method:"MANUAL"
  };
  try {
    await api("/api/transactions",{method:"POST",body:payload});
    setMessage("formMessage","Pengeluaran berhasil disimpan.");
    $("expenseForm").reset(); $("date").value=today(); await refreshDashboard(); await loadTransactions();
  } catch(err) { setMessage("formMessage","Gagal menyimpan: "+err.message,true); }
});
$("voiceButton").addEventListener("click",()=>{
  setMessage("formMessage","Silakan bicara...");
  listenForExpense(text=>{
    const parsed=parseExpenseSpeech(text);
    const confirmed=window.confirm(`Hasil suara: "${text}"\\nNominal terdeteksi: ${parsed.amount?rupiah(parsed.amount):"belum terdeteksi"}\\n\\nLanjutkan mengisi form?`);
    if(confirmed) {
      if(parsed.amount) $("amount").value=parsed.amount;
      $("note").value=text;
      // Voice result is a draft only; user reviews and presses Save.
      setMessage("formMessage","Draft suara siap diperiksa. Lengkapi kategori lalu simpan.");
    }
  },msg=>setMessage("formMessage",msg,true));
});
function initReportFilters() {
  const now = new Date();
  $("reportMonth").innerHTML = Array.from({length:24}, (_,i) => {
    const d = new Date(now.getFullYear(), now.getMonth()-i, 1);
    const value = d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0");
    return `<option value="${value}">${d.toLocaleDateString("id-ID",{month:"long",year:"numeric"})}</option>`;
  }).join("");
  $("reportYear").innerHTML = Array.from({length:10}, (_,i) => {
    const y = String(now.getFullYear()-i); return `<option value="${y}">${y}</option>`;
  }).join("");
  $("reportMonth").value = reportMonth;
  $("reportYear").value = reportYear;
}
function transactionDateParts(value) {
  const m = String(value || "").match(/^(\d{4})-(\d{2})/);
  return m ? {year:m[1], month:m[1]+"-"+m[2]} : null;
}
function filteredReportRows() {
  return transactionRows.filter(t => {
    if (String(t.status || "ACTIVE").toUpperCase() !== "ACTIVE") return false;
    const d = transactionDateParts(t.transaction_date);
    return !!d && (reportMode === "month" ? d.month === reportMonth : d.year === reportYear);
  });
}
function renderCategoryDetail(rows) {
  const panel = $("categoryDetail");
  if (!selectedCategoryId) { panel.hidden = true; panel.innerHTML = ""; return; }
  const category = categories.find(c => String(c.category_id) === String(selectedCategoryId));
  const items = rows.filter(t => String(t.category_id) === String(selectedCategoryId))
    .sort((a,b) => String(b.transaction_date).localeCompare(String(a.transaction_date)));
  const total = items.reduce((sum,t) => sum + Number(t.amount || 0), 0);
  const groups = new Map();
  items.forEach(t => {
    const sub = subcategories.find(s => String(s.subcategory_id) === String(t.subcategory_id));
    const name = sub ? sub.subcategory_name : "Tanpa subkategori";
    groups.set(name, (groups.get(name) || 0) + Number(t.amount || 0));
  });
  panel.hidden = false;
  panel.innerHTML = `<div class="detail-head"><div><span class="eyebrow">RINCIAN KATEGORI</span><h3>${escapeHtml(category?.category_name || "Kategori")}</h3></div><button type="button" id="closeCategoryDetail" class="secondary small">Tutup</button></div>
    <div class="detail-total"><span>Total periode</span><strong>${rupiah(total)}</strong></div>
    <h4>Pengeluaran berdasarkan subkategori</h4>
    ${groups.size ? [...groups].sort((a,b)=>b[1]-a[1]).map(([name,amount])=>`<div class="detail-sub"><span>${escapeHtml(name)}</span><b>${rupiah(amount)}</b></div>`).join("") : '<p class="muted">Belum ada rincian subkategori.</p>'}
    <h4>Transaksi</h4>
    ${items.length ? items.map(t=>`<div class="detail-tx"><div><strong>${escapeHtml(t.merchant || "Pengeluaran")}</strong><small>${escapeHtml(t.transaction_date)} · ${escapeHtml(t.note || "Tanpa catatan")}</small></div><b>${rupiah(t.amount)}</b></div>`).join("") : '<p class="muted">Tidak ada transaksi pada periode ini.</p>'}`;
  $("closeCategoryDetail").addEventListener("click", () => { selectedCategoryId = ""; renderCategoryDetail(rows); });
}
function renderDashboard() {
  const rows = filteredReportRows();
  const total = rows.reduce((sum,t) => sum + Number(t.amount || 0), 0);
  const days = reportMode === "month"
    ? (reportMonth === today().slice(0,7) ? Number(today().slice(8,10)) : new Date(Number(reportMonth.slice(0,4)),Number(reportMonth.slice(5,7)),0).getDate())
    : ((Number(reportYear)%4===0 && (Number(reportYear)%100!==0 || Number(reportYear)%400===0)) ? 366 : 365);
  $("monthTotal").textContent = rupiah(total);
  $("monthMeta").textContent = `${rows.length} transaksi · rata-rata ${rupiah(days ? total/days : 0)}/hari`;
  $("monthLabel").textContent = reportMode === "month" ? reportMonth : reportYear;
  const sums = new Map();
  rows.forEach(t => sums.set(String(t.category_id), (sums.get(String(t.category_id)) || 0) + Number(t.amount || 0)));
  const list = [...sums].map(([id,amount]) => ({id,amount,category:categories.find(c=>String(c.category_id)===id)})).sort((a,b)=>b.amount-a.amount);
  $("categoryBreakdown").innerHTML = list.length ? list.map(c => {
    const share = total ? c.amount/total : 0;
    return `<button type="button" class="category-row category-clickable ${selectedCategoryId===c.id?"selected":""}" data-category-id="${escapeHtml(c.id)}">
      <div class="category-line"><strong>${escapeHtml(c.category?.category_name || "Lainnya")}</strong><span>${rupiah(c.amount)}</span></div>
      <div class="bar"><i style="width:${Math.max(0,Math.min(100,share*100))}%"></i></div>
      <small>${(share*100).toFixed(1)}% dari total · ketuk untuk rincian</small></button>`;
  }).join("") : '<p class="muted">Belum ada pengeluaran pada periode ini.</p>';
  renderCategoryDetail(rows);
}
async function refreshDashboard() {
  transactionRows = await api("/api/transactions");
  renderDashboard();
}
$("reportMode").addEventListener("change", () => {
  reportMode = $("reportMode").value;
  $("monthFilterWrap").hidden = reportMode !== "month";
  $("yearFilterWrap").hidden = reportMode !== "year";
  selectedCategoryId = ""; renderDashboard();
});
$("reportMonth").addEventListener("change", () => { reportMonth=$("reportMonth").value; selectedCategoryId=""; renderDashboard(); });
$("reportYear").addEventListener("change", () => { reportYear=$("reportYear").value; selectedCategoryId=""; renderDashboard(); });
$("categoryBreakdown").addEventListener("click", e => {
  const button = e.target.closest("[data-category-id]"); if (!button) return;
  selectedCategoryId = selectedCategoryId === button.dataset.categoryId ? "" : button.dataset.categoryId;
  renderDashboard();
});

function populateEditSubcategories(categoryId, selectedId="") {
  const list=subcategories.filter(s=>
    String(s.category_id||"").trim().toUpperCase()===String(categoryId||"").trim().toUpperCase() &&
    String(s.status||"ACTIVE").trim().toUpperCase()==="ACTIVE"
  );
  $("editSubcategory").innerHTML='<option value="">Tanpa subkategori</option>'+
    list.map(s=>`<option value="${escapeHtml(s.subcategory_id)}">${escapeHtml(s.subcategory_name)}</option>`).join("");
  $("editSubcategory").value=String(selectedId||"");
}
let editingTransactionId="";
function openEditTransaction(t) {
  editingTransactionId=String(t.transaction_id);
  $("editAmount").value=Number(t.amount||0);
  $("editCategory").innerHTML=categories.map(c=>
    `<option value="${escapeHtml(c.category_id)}">${escapeHtml(c.category_name)}</option>`
  ).join("");
  $("editCategory").value=String(t.category_id||"");
  populateEditSubcategories(t.category_id,t.subcategory_id);
  $("editMerchant").value=t.merchant||"";
  $("editPaymentMethod").innerHTML='<option value="">Tidak ditentukan</option>'+
    paymentMethods.map(p=>`<option value="${escapeHtml(p.payment_method_id)}">${escapeHtml(p.method_name)}</option>`).join("");
  $("editPaymentMethod").value=String(t.payment_method_id||"");
  $("editDate").value=String(t.transaction_date||"").slice(0,10);
  $("editNote").value=t.note||"";
  setMessage("editMessage","");
  $("editTransactionDialog").hidden=false;
}
$("editCategory").addEventListener("change",()=>populateEditSubcategories($("editCategory").value,""));
$("closeEditButton").addEventListener("click",()=>{$("editTransactionDialog").hidden=true;editingTransactionId="";});
$("editTransactionForm").addEventListener("submit",async e=>{
  e.preventDefault();
  if(!editingTransactionId) return;
  const button=$("saveEditButton");
  button.disabled=true;
  button.textContent="Menyimpan...";
  const original=transactionRows.find(t=>String(t.transaction_id)===editingTransactionId)||{};
  const payload={
    transaction_id:editingTransactionId,
    amount:Number($("editAmount").value),
    category_id:$("editCategory").value,
    subcategory_id:$("editSubcategory").value,
    merchant:$("editMerchant").value.trim(),
    payment_method_id:$("editPaymentMethod").value,
    transaction_date:$("editDate").value,
    transaction_time:original.transaction_time||"",
    note:$("editNote").value.trim()
  };
  try {
    await api("/api/transactions",{method:"PUT",body:payload});
    $("editTransactionDialog").hidden=true;
    editingTransactionId="";
    await loadMasters();
    await loadTransactions();
    setMessage("formMessage","Transaksi berhasil diperbarui.");
  } catch(err) {
    setMessage("editMessage","Gagal memperbarui transaksi: "+err.message,true);
  } finally {
    button.disabled=false;
    button.textContent="Simpan perubahan";
  }
});

async function loadTransactions() {
  const rows=await api("/api/transactions");
  transactionRows = rows;
  renderDashboard();
  const activeRows=rows.filter(t=>String(t.status||"ACTIVE").trim().toUpperCase()==="ACTIVE");
  $("transactionList").innerHTML=activeRows.length?activeRows.slice(0,100).map(t=>{
    const cat=categories.find(c=>c.category_id===t.category_id);
    return `<article class="tx">
      <div class="tx-info">
        <strong>${escapeHtml(t.merchant||cat?.category_name||"Pengeluaran")}</strong>
        <small>${escapeHtml(t.transaction_date)} · ${escapeHtml(cat?.category_name||"Lainnya")}</small>
      </div>
      <b class="tx-amount">${rupiah(t.amount)}</b>
      <button type="button" class="edit-tx" data-edit-transaction="${escapeHtml(t.transaction_id)}">Edit</button>
      <button type="button" class="delete-tx" data-transaction-id="${escapeHtml(t.transaction_id)}" aria-label="Hapus transaksi" title="Hapus transaksi">Hapus</button>
    </article>`;
  }).join(""):'<p class="muted">Belum ada transaksi.</p>';
}
$("transactionList").addEventListener("click",async e=>{
  const editButton=e.target.closest(".edit-tx");
  if(editButton) {
    const transaction=transactionRows.find(t=>String(t.transaction_id)===String(editButton.dataset.editTransaction));
    if(transaction) openEditTransaction(transaction);
    return;
  }
  const button=e.target.closest(".delete-tx");
  if(!button) return;

  const transactionId=button.dataset.transactionId;
  const row=button.closest(".tx");
  const merchant=row?.querySelector(".tx-info strong")?.textContent || "transaksi ini";

  if(!window.confirm(`Hapus "${merchant}" dari riwayat? Transaksi tidak akan dihitung lagi dalam Ringkasan.`)) return;

  button.disabled=true;
  button.textContent="Menghapus...";
  try {
    await api("/api/transactions",{method:"DELETE",body:{transaction_id:transactionId}});
    await Promise.all([refreshDashboard(),loadTransactions()]);
  } catch(err) {
    button.disabled=false;
    button.textContent="Hapus";
    window.alert("Gagal menghapus transaksi: "+err.message);
  }
});
$("refreshButton").addEventListener("click",loadTransactions);
function showTab(tab) {
  ["home","add","history"].forEach(x=>{$(x+"Panel").hidden=x!==tab;});
  document.querySelectorAll(".tab").forEach(b=>b.classList.toggle("active",b.dataset.tab===tab));
}
document.querySelectorAll(".tab").forEach(b=>b.addEventListener("click",()=>showTab(b.dataset.tab)));
function escapeHtml(value) { return String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

boot();
