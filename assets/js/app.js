import { api, setToken, getToken, clearToken, showLoading, hideLoading } from "./api.js";
import { listenForExpense, parseExpenseSpeech } from "./voice.js";

const $ = id => document.getElementById(id);
const rupiah = n => new Intl.NumberFormat("id-ID",{style:"currency",currency:"IDR",maximumFractionDigits:0}).format(Number(n||0));
let categories = [], subcategories = [], paymentMethods = [];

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
async function refreshDashboard() {
  const month=today().slice(0,7);
  const data=await api(`/api/analytics?month=${month}`);
  $("monthTotal").textContent=rupiah(data.total);
  $("monthMeta").textContent=`${data.transaction_count} transaksi · rata-rata ${rupiah(data.daily_average)}/hari`;
  $("monthLabel").textContent=month;
  $("categoryBreakdown").innerHTML=data.category_breakdown.length?data.category_breakdown.map(c=>`
    <div class="category-row"><div class="category-line"><strong>${escapeHtml(c.category_name)}</strong><span>${rupiah(c.amount)}</span></div>
    <div class="bar"><i style="width:${Math.max(0,Math.min(100,c.share*100))}%"></i></div>
    <small>${(c.share*100).toFixed(1)}% dari total</small></div>`).join(""):'<p class="muted">Belum ada pengeluaran bulan ini.</p>';
}
async function loadTransactions() {
  const rows=await api("/api/transactions");
  const activeRows=rows.filter(t=>String(t.status||"ACTIVE").trim().toUpperCase()==="ACTIVE");
  $("transactionList").innerHTML=activeRows.length?activeRows.slice(0,100).map(t=>{
    const cat=categories.find(c=>c.category_id===t.category_id);
    return `<article class="tx">
      <div class="tx-info">
        <strong>${escapeHtml(t.merchant||cat?.category_name||"Pengeluaran")}</strong>
        <small>${escapeHtml(t.transaction_date)} · ${escapeHtml(cat?.category_name||"Lainnya")}</small>
      </div>
      <b class="tx-amount">${rupiah(t.amount)}</b>
      <button type="button" class="delete-tx" data-transaction-id="${escapeHtml(t.transaction_id)}" aria-label="Hapus transaksi" title="Hapus transaksi">Hapus</button>
    </article>`;
  }).join(""):'<p class="muted">Belum ada transaksi.</p>';
}
$("transactionList").addEventListener("click",async e=>{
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
