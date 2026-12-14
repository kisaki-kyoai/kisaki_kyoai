import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js';
import {getAuth,signInWithEmailAndPassword,EmailAuthProvider,reauthenticateWithCredential,signOut,setPersistence,browserSessionPersistence,onAuthStateChanged} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js';
import {Bytes,getFirestore,collection,doc,getDocs,getDocFromServer,query,where,runTransaction,setDoc,deleteDoc,updateDoc} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js';
import {config} from './firebase-config.js';
const app = initializeApp(config), auth = getAuth(app), db = getFirestore(app);
const $=id=>document.getElementById(id);
const scents=['オレンジ','ラベンダー','ベルガモット','ユーカリ'],kinds={lotion:['化粧水',650],cream:['クリーム',650],set:['セット',1200]};
const tables=['inventory','lots','sales','production','consignment','payments','expenses','operators','storeStock'];
let logged=false,protectedAccess=false,page='home',kind='set',s1=scents[0],s2=scents[1],cart=[],busy=false;
let checkoutInFlight = false;
let pendingCheckout = null;
let customerWindow = null;
let confirmedDisplay = null;
let canWrite = false;
let canCheckout = false;
let loginInFlight = false;

const checkoutKey = () => 'kisaki-checkout:' + config.projectId + ':' + auth.currentUser.uid;
function savePending(checkout) {
  if (checkout) localStorage.setItem(checkoutKey(), JSON.stringify(checkout));
  else localStorage.removeItem(checkoutKey());
  pendingCheckout = checkout;
}

const ownerUid = 'Js1P2zEYrLf3svFebllofJrXyhd2';
const isAdmin = (user, member) => user.uid === ownerUid || member?.role === 'admin';

async function restoreSession(user) {
  const member = user.uid === ownerUid ? null :
    (await getDocFromServer(doc(db, 'members', user.uid))).data();
  if (user.uid !== ownerUid && !(member?.active === true && ['admin', 'pos'].includes(member.role))) {
    await signOut(auth);
    throw Error('このアカウントには利用権限がありません');
  }
  pendingCheckout = JSON.parse(localStorage.getItem(checkoutKey()) || 'null');
  canWrite = isAdmin(user, member);
  canCheckout = true;
  $('logout').textContent = 'アカウント切替 / ログアウト';
  logged = true;
  protectedAccess = false;
  document.querySelectorAll('[data-page]').forEach(button => {
    const target = button.dataset.page;
    button.classList.toggle('hidden', !canWrite && (protectedPages.includes(target) || target === 'stock'));
  });
  show(pendingCheckout ? 'pos' : 'home');
}
const yen=n=>Number(n).toLocaleString('ja-JP')+'円',esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const id=(k,s)=>`${k}|${s}`,lotId=(k,s,l)=>`${k}|${s}|${l}`,storeId=(store,k,s,l)=>encodeURIComponent(store)+'|'+lotId(k,s,l);
const today=()=>new Date().toLocaleDateString('sv-SE');const now=()=>new Date().toISOString();
const ensureOnline=()=>{if(!navigator.onLine)throw Error('オフラインのため保存できません。接続を確認してください。')};
const validQty=n=>Number.isSafeInteger(n)&&n>0&&n<=99999;
function notice(message,error=false){$('message').innerHTML=`<p class="${error?'danger':'good'}" role="status">${esc(message)}</p>`;window.scrollTo(0,0)}
async function records(table){ensureOnline();return (await getDocs(collection(db,table))).docs.map(d=>({...d.data(),id:d.id}))}
async function transact(fn){ensureOnline();if(busy)throw Error('処理中です');busy=true;try{return await runTransaction(db,fn)}finally{busy=false}}
async function safeAction(fn){try{await fn()}catch(e){notice(e.message||'処理に失敗しました',true)}finally{if(page==='pos')renderCart()}}
const protectedPages=['sales','production','consignment','admin','expenses','settings'];
function show(p){if(!logged){$('login').classList.remove('hidden');$('home').classList.add('hidden');$('workspace').classList.add('hidden');return}if(p==='stock'&&!canWrite){notice('管理者権限が必要です',true);return}if(protectedPages.includes(p)&&(!canWrite||!protectedAccess)){notice('管理者認証が必要です',true);return}page=p;$('login').classList.add('hidden');$('home').classList.toggle('hidden',p!=='home');$('workspace').classList.toggle('hidden',p==='home');for(const name of ['pos','stock','sales','production','consignment','admin','expenses','settings','documents'])$(name).classList.toggle('hidden',p!==name);$('pageTitle').textContent={pos:'POSレジ',documents:'社内資料',stock:'在庫管理',sales:'売上管理',production:'製造管理',consignment:'委託販売管理',admin:'管理者専用',expenses:'経費管理',settings:'担当者・設定'}[p]||'';if(p==='home'){if(canWrite)refreshHome();else $('stats').replaceChildren();}else refreshPage();window.scrollTo(0,0)}
async function stepUp() {
  if (!canWrite) {
    if (busy || checkoutInFlight || pendingCheckout) throw Error('会計を完了してください');
    if (cart.length && !confirm('カートを破棄しますか？')) return false;
    if (confirm('管理者アカウントに切り替えますか？')) {
      await signOut(auth);
      location.reload();
    }
    return false;
  }
  const dialog = $('adminAuth');
  const password = $('adminPassword');
  password.value = '';
  dialog.returnValue = '';
  if (dialog.open) return false;
  dialog.showModal();
  await new Promise(resolve => dialog.addEventListener('close', resolve, {once: true}));
  const value = password.value;
  password.value = '';
  const user = auth.currentUser;
  if (dialog.returnValue !== 'authorize' || !value || !user) return false;
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, value));
    const member = user.uid === ownerUid ? null :
      (await getDocFromServer(doc(db, 'members', user.uid))).data();
    if (auth.currentUser?.uid !== user.uid ||
        !(user.uid === ownerUid || (member?.active === true && isAdmin(user, member)))) {
      throw Error('管理者権限がありません');
    }
    protectedAccess = true;
    return true;
  } catch {
    notice('管理者認証に失敗しました', true);
    return false;
  }
}

$('loginForm').addEventListener('submit', event => {
  event.preventDefault();
  void (async () => {
    if (loginInFlight) return;
    loginInFlight = true;
    $('loginButton').disabled = true;
    $('loginError').classList.remove('danger');
    $('loginError').textContent = '認証を確認しています…';
    try {
      await setPersistence(auth, browserSessionPersistence);
      const result = await signInWithEmailAndPassword(auth, $('loginId').value.trim(), $('loginPw').value);
      await restoreSession(result.user);
      $('loginPw').value = '';
      $('loginError').textContent = '';
      notice('ログインしました');
    } catch (error) {
      const messages = {
        'auth/invalid-credential': 'メールアドレスまたはパスワードを確認してください。',
        'auth/wrong-password': 'パスワードを確認してください。',
        'auth/user-not-found': 'Firebaseに登録されたメールアドレスを確認してください。',
        'auth/network-request-failed': 'Firebaseとの通信に失敗しました。',
        'auth/operation-not-allowed': 'Firebaseでメール／パスワード認証が無効になっています。',
        'auth/too-many-requests': '試行回数が上限に達しました。時間をおいて試してください。'
      };
      $('loginError').textContent = (messages[error.code] || error.message || 'ログインに失敗しました。')
        + (error.code ? '（' + error.code + '）' : '');
      $('loginError').classList.add('danger');
    } finally {
      loginInFlight = false;
      $('loginButton').disabled = false;
    }
  })();
});
$('logout').onclick = () => safeAction(async () => {
  if (checkoutInFlight || busy || pendingCheckout) throw Error('会計確認・保存終了後にログアウトしてください');
  if (cart.length && !confirm('カートを破棄してアカウントを切り替えますか？')) return;
  await signOut(auth);
  location.reload();
});
$('back').onclick = () => show('home');
onAuthStateChanged(auth, user => {
  if (user) {
    if (!loginInFlight && !logged) safeAction(() => restoreSession(user));
    return;
  }
  logged = false;
  clearDocuments();
  salesCache = []; salesOperators = []; salesConsignments = []; coPrices.clear();
  for (const id of ['salesTable','salesSummary','productSales','scentSales','salesRanking','productionTable','coTable','paymentTable','expenseTable','expenseSummary','payerTable','operatorTable','financialSummary','saleDetailBody']) { if ($(id)) $(id).replaceChildren(); }
  if ($('saleDetail')?.open) $('saleDetail').close();
  canWrite = false;
  canCheckout = false;
  protectedAccess = false;
  pendingCheckout = null;
  cart = [];
  $('cash').value = '';
  $('operator').value = '';
  confirmedDisplay = null;
  showCustomer(null);
  show('login');
});
document.querySelectorAll('[data-page]').forEach(button => {
  button.onclick = () => safeAction(async () => {
    const target = button.dataset.page;
    if (protectedPages.includes(target) && !protectedAccess && !await stepUp()) return;
    show(target);
  });
});
const documentPdfs = {
  'sales-guide': '販売先交渉ガイドライン',
  'settlement-form': '月次販売数集計・精算表（記入用）'
};
const documentPdfUrls = new Set();

function clearDocumentPdfs() {
  for (const url of documentPdfUrls) URL.revokeObjectURL(url);
  documentPdfUrls.clear();
  $('documents-pdfs').replaceChildren();
  $('documents-pdf-status').textContent = '';
  $('documents-pdf-file').value = '';
  $('documents-pdf-admin').hidden = true;
}

async function refreshDocumentPdfs(user) {
  $('documents-pdf-admin').hidden = !canWrite;
  const status = $('documents-pdf-status');
  status.textContent = 'PDFを確認しています…';
  try {
    const snapshots = await Promise.all(Object.keys(documentPdfs).map(id =>
      getDocFromServer(doc(db, 'internalDocuments', id))));
    if (auth.currentUser !== user || page !== 'documents') return;
    const list = $('documents-pdfs');
    list.replaceChildren();
    for (const snapshot of snapshots) {
      if (!snapshot.exists()) continue;
      const content = snapshot.data().pdf;
      if (!(content instanceof Bytes)) continue;
      const url = URL.createObjectURL(new Blob([content.toUint8Array()], {type: 'application/pdf'}));
      documentPdfUrls.add(url);
      const row = document.createElement('p');
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = documentPdfs[snapshot.id] + '（PDFを開く）';
      const download = document.createElement('a');
      download.href = url;
      download.download = documentPdfs[snapshot.id] + '.pdf';
      download.textContent = 'ダウンロード';
      row.append(link, '　', download);
      list.append(row);
    }
    status.textContent = list.childElementCount ? '' : '公開済みのPDFはありません。';
  } catch {
    if (auth.currentUser === user && page === 'documents') status.textContent = 'PDF一覧を開けませんでした。';
  }
}

$('documents-pdf-upload').onclick = async () => {
  const user = auth.currentUser;
  if (!canWrite || !user) return;
  const input = $('documents-pdf-file');
  const file = input.files[0];
  const id = $('documents-pdf-kind').value;
  const status = $('documents-pdf-status');
  if (!Object.hasOwn(documentPdfs, id) || !file || file.size > 950000 || file.size < 8) {
    status.textContent = '950 KB以下のPDFを選択してください。';
    return;
  }
  const button = $('documents-pdf-upload');
  button.disabled = true;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
      status.textContent = 'PDFの形式を確認してください。';
      return;
    }
    if (auth.currentUser !== user || page !== 'documents') return;
    await setDoc(doc(db, 'internalDocuments', id), {pdf: Bytes.fromUint8Array(bytes)});
    if (auth.currentUser !== user || page !== 'documents') return;
    clearDocumentPdfs();
    await refreshDocumentPdfs(user);
    if (auth.currentUser === user && page === 'documents' && !status.textContent) {
      status.textContent = documentPdfs[id] + 'を登録しました。';
    }
  } catch {
    if (auth.currentUser === user && page === 'documents') status.textContent = 'PDFを登録できませんでした。';
  } finally {
    button.disabled = false;
  }
};

function clearDocuments() {
  clearDocumentPdfs();
  for (const key of ['terms', 'guide']) {
    $('documents-' + key).textContent = '';
    $('documents-' + key + '-panel').hidden = true;
  }
  $('documents-status').textContent = '';
}

async function refreshDocuments() {
  const user = auth.currentUser;
  clearDocuments();
  void refreshDocumentPdfs(user);
  $('documents-status').textContent = '社内資料を読み込んでいます…';
  try {
    const snapshot = await getDocFromServer(doc(db, 'internalDocuments', 'retail'));
    if (auth.currentUser !== user || page !== 'documents') return;
    const contents = snapshot.data();
    if (!contents || !['terms', 'guide'].every(key => typeof contents[key] === 'string' && contents[key])) {
      $('documents-status').textContent = '社内資料は準備中です。';
      return;
    }
    for (const key of ['terms', 'guide']) {
      $('documents-' + key).textContent = contents[key];
      $('documents-' + key + '-panel').hidden = false;
    }
    $('documents-status').textContent = '';
  } catch {
    if (auth.currentUser === user && page === 'documents') {
      $('documents-status').textContent = '社内資料を開けません。接続とログイン状態を確認してください。';
    }
  }
}

async function refreshPage(){try{if(page==='documents')await refreshDocuments();if(page==='pos')await refreshPos();if(page==='stock')await refreshStock();if(page==='sales')await refreshSales();if(page==='production')await refreshProduction();if(page==='consignment')await refreshConsignment();if(page==='expenses')await refreshExpenses();if(page==='settings')await refreshOperators();if(page==='admin')await refreshFinancials()}catch(e){notice(e.message,true)}}
async function refreshFinancials() {
  const [sales, consignments, payments, expenses] = await Promise.all(
    ['sales', 'consignment', 'payments', 'expenses'].map(records));
  const sum = (rows, field) => rows.reduce((total, row) => total + Number(row[field] || 0), 0);
  const pos = sum(sales.filter(row => !row.voided), 'total');
  const consignment = sum(consignments.filter(row => row.type === 'sale' && !row.voided), 'amount');
  const received = sum(payments, 'amount');
  const paid = sum(expenses.filter(row => row.paid), 'amount');
  const rows = [
    ['POS売上', pos], ['委託販売報告額', consignment], ['売上合計', pos + consignment],
    ['委託入金額', received], ['経費合計', sum(expenses, 'amount')],
    ['精算済経費', paid], ['未精算経費', sum(expenses, 'amount') - paid]
  ];
  $('financialSummary').innerHTML = table(['項目', '金額'], rows.map(([label, value]) => [label, yen(value)]));
}
async function refreshHome(){try{const inventory=await records('inventory');const stats=[['自社在庫',inventory.reduce((n,x)=>n+(Number(x.qty)||0),0)+'個'],['売上・経費・入金','管理者認証後に各管理画面で確認']];$('stats').innerHTML=stats.map(([a,b])=>`<div class="panel"><div class="muted">${a}</div><strong>${b}</strong></div>`).join('')}catch(e){notice(e.message,true)}}
const required=items=>{const result={};for(const x of items){const keys=x.kind==='set'?[id('lotion',x.s1),id('cream',x.s2)]:[id(x.kind,x.s1)];for(const k of keys)result[k]=(result[k]||0)+x.qty}return result};
const scentFiles = {
  'オレンジ': 'orange', 'ユーカリ': 'eucalyptus',
  'ベルガモット': 'bergamot', 'ラベンダー': 'lavender'
};
function drawScents() {
  const primaryProduct = kind === 'cream' ? 'cream' : 'lotion';
  $('firstScentLabel').textContent = kinds[primaryProduct][0] + 'の香り';
  const groups = [
    ['scent1', primaryProduct, s1, value => { s1 = value; }],
    ['scent2', 'cream', s2, value => { s2 = value; }]
  ];
  for (const [id, product, selected, select] of groups) {
    const box = $(id);
    box.innerHTML = scents.map(scent => {
      const active = scent === selected;
      return `<button type="button" class="${active ? 'active' : ''}" aria-pressed="${active}" data-scent="${esc(scent)}"><img src="./images/${product}-${scentFiles[scent]}.jpg" alt=""><span>${esc(scent)}</span></button>`;
    }).join('');
    box.querySelectorAll('button').forEach(button => {
      button.onclick = () => {
        select(button.dataset.scent);
        drawScents();
        refreshPos();
      };
    });
  }
  $('second').classList.toggle('hidden', kind !== 'set');
  document.querySelectorAll('[data-kind]').forEach(button => {
    button.classList.toggle('active', button.dataset.kind === kind);
  });
}

function adjustQuantity(delta) {
  const input = $('qty');
  const current = input.valueAsNumber;
  input.value = Math.max(Number(input.min), Math.min(Number(input.max),
    Number.isFinite(current) ? Math.trunc(current) + delta : 1));
}
$('qtyMinus').onclick = () => adjustQuantity(-1);
$('qtyPlus').onclick = () => adjustQuantity(1);
document.querySelectorAll('[data-kind]').forEach(b=>b.onclick=()=>{kind=b.dataset.kind;drawScents();refreshPos()});
function customerState(items, total, cash, confirmed = false) {
  return {
    items: items.map(item => ({
      name: kinds[item.kind][0],
      scent: item.kind === 'set' ? item.s1 + '／' + item.s2 : item.s1,
      quantity: item.qty,
      amount: kinds[item.kind][1] * item.qty
    })),
    total,
    cash,
    confirmed
  };
}

function showCustomer(state) {
  if (!customerWindow || customerWindow.closed) return;
  customerWindow.postMessage({type: 'kisaki-customer-state', state}, location.origin);
}

$('openCustomer').onclick = () => {
  customerWindow = window.open('./customer.html', 'kisaki-customer-display');
  if (!customerWindow) {
    notice('客面表示を開けませんでした。ブラウザのポップアップ設定を確認してください。', true);
    return;
  }
  renderCart();
};

window.addEventListener('message', event => {
  if (event.origin === location.origin && event.source === customerWindow
      && event.data?.type === 'kisaki-customer-ready') renderCart();
});

$('cashKeypad').querySelectorAll('[data-cash-key]').forEach(button => {
  button.onclick = () => {
    const input = $('cash');
    if (input.disabled) return;
    const current = /^[0-9]+$/.test(input.value) ? input.value : '';
    const key = button.dataset.cashKey;
    if (key === 'clear') input.value = '';
    else if (key === 'backspace') input.value = current.slice(0, -1);
    else {
      const next = Number(current + key);
      if (!Number.isSafeInteger(next)) return;
      input.value = String(next);
    }
    renderCart();
  };
});

function renderCart(){const displayedCart=pendingCheckout?.items??cart;const total=displayedCart.reduce((n,x)=>n+kinds[x.kind][1]*x.qty,0);$('cart').innerHTML=displayedCart.length?displayedCart.map((x,i)=>`<div class="flex line"><div>${kinds[x.kind][0]} ×${x.qty}<div class="muted">${esc(x.s1)} ${x.kind==='set'?'＋'+esc(x.s2):''}</div></div><button data-remove="${i}">削除</button></div>`).join(''):'<p class="muted">商品を選択してください</p>';$('cart').querySelectorAll('[data-remove]').forEach(b=>b.onclick=()=>{if(checkoutInFlight||pendingCheckout)return;cart.splice(Number(b.dataset.remove),1);renderCart()});$('total').textContent=yen(total);const cash=pendingCheckout?.cash??Number($('cash').value);$('change').textContent=!pendingCheckout&&$('cash').value===''?'お釣り：—':cash>=total?'お釣り：'+yen(cash-total):'不足：'+yen(total-cash);$('checkout').textContent=pendingCheckout?'同じ取引を再試行':'会計を確定';$('checkout').disabled=!canCheckout||busy||checkoutInFlight||!navigator.onLine||(!pendingCheckout&&(!cart.length||!$('operator').value||!Number.isSafeInteger(cash)||cash<total));$('checkPending').disabled=!pendingCheckout||checkoutInFlight||!navigator.onLine;$('operator').disabled=Boolean(pendingCheckout)||checkoutInFlight;$('cash').disabled=Boolean(pendingCheckout)||checkoutInFlight;$('pendingInfo').textContent=pendingCheckout?'確認待ち：'+pendingCheckout.id+' ／ '+pendingCheckout.operator+' ／ お預かり '+yen(pendingCheckout.cash):'';
  $('cashKeypad').disabled = $('cash').disabled;
  const hasCash = pendingCheckout || $('cash').value !== '';
  const validCash = hasCash && Number.isSafeInteger(cash) && cash >= 0 ? cash : null;
  showCustomer(logged ? (displayedCart.length
    ? customerState(displayedCart, total, validCash)
    : confirmedDisplay || customerState([], 0, null)) : null);
}
$('cash').oninput=renderCart;document.querySelectorAll('[data-cash]').forEach(b=>b.onclick=()=>{if(pendingCheckout||checkoutInFlight)return;$('cash').value=b.dataset.cash==='exact'?cart.reduce((n,x)=>n+kinds[x.kind][1]*x.qty,0):b.dataset.cash;renderCart()});
$('clearCart').onclick=()=>{if(checkoutInFlight||pendingCheckout)return;confirmedDisplay=null;cart=[];renderCart()};$('operatorLogout').onclick=()=>{if(checkoutInFlight||pendingCheckout)return;$('operator').value='';confirmedDisplay=null;cart=[];$('cash').value='';renderCart();notice('販売担当者をログアウトしました')};
async function refreshPos(){const [inventory,operators]=await Promise.all([records('inventory'),records('operators')]);const chosen=$('operator').value;$('operator').innerHTML='<option value="">担当者を選択</option>'+operators.sort((a,b)=>a.name.localeCompare(b.name,'ja')).map(o=>`<option value="${esc(o.name)}">${esc(o.name)}</option>`).join('');$('operator').value=chosen;$('operator').onchange=()=>{if(checkoutInFlight||pendingCheckout){notice('未確認の会計があるため担当者を変更できません',true);return}if(cart.length){cart=[];$('cash').value='';notice('担当者変更のためカートを初期化しました')}renderCart()};const map=Object.fromEntries(inventory.map(x=>[x.id,x.qty]));$('stockHint').textContent=Object.entries(required([{kind,s1,s2,qty:1}])).map(([k])=>`${k.replace('|','・')}：${map[k]||0}個`).join(' / ');renderCart()}
$('addCart').onclick=()=>safeAction(async()=>{if(checkoutInFlight||pendingCheckout)throw Error('未確認の会計があります。先に会計状態を確認してください');const qty=Number($('qty').value);if(!validQty(qty)||qty>999)throw Error('数量が不正です');const item={kind,s1,s2,qty};const inv=Object.fromEntries((await records('inventory')).map(x=>[x.id,x.qty]));for(const [k,n] of Object.entries(required([...cart,item])))if((inv[k]||0)<n)throw Error(k+' の在庫が不足しています');confirmedDisplay=null;cart.push(item);renderCart()});
$('checkout').onclick = () => safeAction(async () => {
  if (!canCheckout || busy || checkoutInFlight) return;
  ensureOnline();
  checkoutInFlight = true;
  renderCart();
  try {
    if (!pendingCheckout) {
      const operator = $('operator').value;
      const items = structuredClone(cart);
      const total = items.reduce((sum, item) => sum + kinds[item.kind][1] * item.qty, 0);
      const cash = Number($('cash').value);
      if (!operator || !items.length || !Number.isSafeInteger(cash) || cash < total) {
        throw Error('担当者・商品・お預かり金を確認してください');
      }
      savePending({id: auth.currentUser.uid + '_' + doc(collection(db, 'sales')).id, operator, items, total, cash,
        createdAt: now(), createdBy: auth.currentUser.uid});
    }

    const {id, operator: operatorAtCheckout, items, total, cash, createdAt, createdBy} = pendingCheckout;
    const saleRef = doc(db, 'sales', id);
    const needs = required(items);
    const keys = Object.keys(needs);
    const lotQueries = await Promise.all(keys.map(key =>
      getDocs(query(collection(db, 'lots'), where('stockKey', '==', key)))));
    const lotRefs = lotQueries.flatMap(result => result.docs);
    await transact(async tx=>{const saleSnap=await tx.get(saleRef);if (saleSnap.exists()) {
      if (saleSnap.data().createdBy !== createdBy) throw Error('取引IDの所有者が一致しません');
      return;
    }const invDocs=await Promise.all(keys.map(k=>tx.get(doc(db,'inventory',k))));for(let i=0;i<keys.length;i++)if((invDocs[i].data()?.qty||0)<needs[keys[i]])throw Error(keys[i]+'の在庫不足');const lotDocs=await Promise.all(lotRefs.map(ref=>tx.get(ref.ref)));const lotByKey={};for(const ld of lotDocs){if(!ld.exists())continue;const x=ld.data();(lotByKey[x.stockKey]??=[]).push({ref:ld.ref,...x})}const allocations={};const writes=[];for(const k of keys){let remaining=needs[k];allocations[k]=[];for(const x of (lotByKey[k]||[]).sort((a,b)=>a.date.localeCompare(b.date)||a.lot.localeCompare(b.lot))){const n=Math.min(remaining,x.qty);if(n>0){writes.push([x.ref,x.qty-n]);allocations[k].push({lot:x.lot,qty:n});remaining-=n}if(!remaining)break}if(remaining)throw Error(k+' のロット在庫不足')}const changes = {};
    for(let i=0;i<keys.length;i++) changes['inventory/'+keys[i]]={before:invDocs[i].data().qty,after:invDocs[i].data().qty-needs[keys[i]],key:keys[i]};
    for(const [ref,qty] of writes){const old=lotDocs.find(x=>x.ref.path===ref.path).data();changes[ref.path]={before:old.qty,after:qty,key:old.stockKey};}
    if(!canWrite && (Object.keys(changes).length>8 || items.length>8)) throw Error('社員会計は明細8行・在庫更新8件までです。管理者に相談してください。');
    for(const [path,c] of Object.entries(changes)) tx.update(doc(db,path),{qty:c.after,lastSale:id});
    tx.set(saleRef,{createdAt,createdBy,operator:operatorAtCheckout,items,total,cash,change:cash-total,allocations,voided:false,changes,changeKeys:Object.keys(changes)})});
    finishCheckout('会計を保存しました：' + yen(total) + ' ／ 取引ID：' + id);
    await refreshPos();
  } catch (error) {
    if (!pendingCheckout) throw error;
    notice('取引を端末に保持しました。「会計状態を確認」を押してください。詳細：' + error.message, true);
  } finally {
    checkoutInFlight = false;
    renderCart();
  }
});

function finishCheckout(message) {
  const {items, total, cash} = pendingCheckout;
  savePending(null);
  confirmedDisplay = customerState(items, total, cash, true);
  showCustomer(confirmedDisplay);
  cart = [];
  $('cash').value = '';
  notice(message);
}
async function refreshStock(){const [inventory,lots]=await Promise.all([records('inventory'),records('lots')]);$('stockTable').innerHTML=table(['商品・香り','残数'],inventory.map(x=>[esc(x.id.replace('|','・')),x.qty]));$('lotTable').innerHTML=table(['商品・香り','ロット','製造日','残数'],lots.map(x=>[esc(x.stockKey.replace('|','・')),esc(x.lot),esc(x.date),x.qty]))}
function table(headers,rows){return '<table><thead><tr>'+headers.map(h=>`<th>${h}</th>`).join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(v=>`<td>${v}</td>`).join('')+'</tr>').join('')+'</tbody></table>'}
const salesMonthFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit'});
const salesMonthOf=value=>{const d=new Date(value);return Number.isFinite(d.getTime())?salesMonthFormat.format(d):''};
const salesDate=value=>new Date(value).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'});
let salesCache=[],salesOperators=[],salesConsignments=[];
$('salesMonth').value=salesMonthOf(new Date());
function selectedSales(){return salesCache.filter(s=>(!$('salesMonth').value||salesMonthOf(s.createdAt)===$('salesMonth').value)&&(!$('salesOperator').value||s.operator===$('salesOperator').value)&&(!$('salesKind').value||(s.items||[]).some(i=>i.kind===$('salesKind').value)))}
function itemPrice(i){return Number(i.unitPrice??kinds[i.kind]?.[1]??0)}
function itemLabel(i){return (kinds[i.kind]?.[0]??i.kind)+'・'+(i.kind==='set'?'化粧水 '+i.s1+' ／ クリーム '+i.s2:i.s1)}
async function refreshSales(){const [sales,consignment,operators]=await Promise.all(['sales','consignment','operators'].map(records));salesCache=sales.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));salesConsignments=consignment;salesOperators=[...new Set([...operators.map(o=>o.name),...sales.map(s=>s.operator||'未設定')])];const selected=$('salesOperator').value;$('salesOperator').innerHTML='<option value="">全員</option>'+salesOperators.map(n=>`<option value="${esc(n)}">${esc(n)}</option>`).join('');$('salesOperator').value=selected;renderSales()}
function renderSales(){const sales=selectedSales(),active=sales.filter(s=>!s.voided),total=active.reduce((n,s)=>n+Number(s.total||0),0);const month=$('salesMonth').value;const co=salesConsignments.filter(x=>x.type==='sale'&&!x.voided&&(!month||String(x.date).startsWith(month))).reduce((n,x)=>n+Number(x.amount||0),0);const product=Object.fromEntries(Object.keys(kinds).map(k=>[k,{qty:0,amount:0}]));const scentTotals={};for(const s of active){for(const i of s.items||[]){if(!product[i.kind])continue;product[i.kind].qty+=Number(i.qty);product[i.kind].amount+=itemPrice(i)*Number(i.qty);for(const [k,n] of Object.entries(required([i])))scentTotals[k]=(scentTotals[k]||0)+n}}
$('salesSummary').innerHTML=`<p class="big">${yen(total)}</p><p>会計件数：${active.length}件 ／ 販売点数：${Object.values(product).reduce((n,x)=>n+x.qty,0)}点</p><p>委託販売報告（期間全体）：${yen(co)}</p><p class="muted">商品・担当者の絞り込みは会計単位です。該当会計の全商品を集計します。</p>`;
$('productSales').innerHTML=table(['商品','販売数','売上金額'],Object.entries(product).map(([k,x])=>[kinds[k][0],x.qty+(k==='set'?'組':'個'),yen(x.amount)]));$('scentSales').innerHTML=table(['香り','化粧水','クリーム','合計'],scents.map(s=>[esc(s),scentTotals[id('lotion',s)]||0,scentTotals[id('cream',s)]||0,(scentTotals[id('lotion',s)]||0)+(scentTotals[id('cream',s)]||0)]));
const ranks=new Map(salesOperators.map(n=>[n,{name:n,total:0,count:0,qty:0}]));for(const s of salesCache.filter(s=>!s.voided&&(!month||salesMonthOf(s.createdAt)===month))){const name=s.operator||'未設定';if(!ranks.has(name))ranks.set(name,{name,total:0,count:0,qty:0});const r=ranks.get(name);r.total+=Number(s.total||0);r.count++;r.qty+=(s.items||[]).reduce((n,i)=>n+Number(i.qty||0),0)}const ranked=[...ranks.values()].sort((a,b)=>b.total-a.total||a.name.localeCompare(b.name,'ja'));$('salesRanking').innerHTML=table(['順位','販売員','売上金額','販売点数','会計件数'],ranked.map((r,i)=>[ranked.findIndex(x=>x.total===r.total)+1,esc(r.name),yen(r.total),r.qty,r.count]));
$('salesTable').innerHTML=table(['日時','担当者','金額','状態','操作'],sales.map(s=>[esc(salesDate(s.createdAt)),esc(s.operator),yen(s.total),s.voided?'取消済':'有効',`<button data-detail="${esc(s.id)}">明細</button> `+(s.voided?'':`<button data-void="${esc(s.id)}">取消</button>`)]));$('salesTable').querySelectorAll('[data-detail]').forEach(b=>b.onclick=()=>showSaleDetail(sales.find(s=>s.id===b.dataset.detail)));
$('salesTable').querySelectorAll('[data-void]').forEach(b=>b.onclick=()=>safeAction(async()=>{if(!confirm('この会計を取り消しますか？'))return;const saleRef=doc(db,'sales',b.dataset.void);await transact(async tx=>{const saleSnap=await tx.get(saleRef);if(!saleSnap.exists()||saleSnap.data().voided)throw Error('取消済みです');const sale=saleSnap.data(),changes=required(sale.items),invRefs=Object.keys(changes).map(k=>doc(db,'inventory',k)),lotEntries=sale.changes?Object.entries(sale.changes).filter(([path])=>path.startsWith('lots/')).map(([path,c])=>({ref:doc(db,path),qty:c.before-c.after})):Object.entries(sale.allocations||{}).flatMap(([k,arr])=>arr.map(a=>({ref:doc(db,'lots',lotId(...k.split('|'),a.lot)),qty:a.qty})));const invSnaps=await Promise.all(invRefs.map(r=>tx.get(r))),lotSnaps=await Promise.all(lotEntries.map(a=>tx.get(a.ref)));for(let i=0;i<invRefs.length;i++)tx.update(invRefs[i],{qty:(invSnaps[i].data()?.qty||0)+changes[Object.keys(changes)[i]]});for(let i=0;i<lotEntries.length;i++)tx.update(lotEntries[i].ref,{qty:(lotSnaps[i].data()?.qty||0)+lotEntries[i].qty});tx.update(saleRef,{voided:true,voidedAt:now()})});notice('会計を取り消しました');await refreshSales()}))
}
function showSaleDetail(s){if(!s)return;const allocations=Object.entries(s.allocations||{}).flatMap(([k,arr])=>arr.map(x=>[esc((kinds[k.split('|')[0]]?.[0]||k.split('|')[0])+'・'+k.split('|')[1]),esc(x.lot),x.qty]));$('saleDetailBody').innerHTML=`<p>${esc(salesDate(s.createdAt))} ／ ${esc(s.operator)} ／ ${s.voided?'取消済':'会計完了'}</p><div class="scroll">${table(['商品・香り','数量','単価','金額'],(s.items||[]).map(i=>[esc(itemLabel(i)),i.qty,yen(itemPrice(i)),yen(itemPrice(i)*i.qty)]))}</div><p class="big">合計 ${yen(s.total)}</p><p>お預かり ${yen(s.cash)} ／ お釣り ${yen(s.change)}</p><h3>ロット別出庫明細</h3><div class="scroll">${table(['商品・香り','ロット','数量'],allocations)}</div><p class="muted">取引ID：${esc(s.id)}</p>`;$('saleDetail').showModal()}
for(const k of ['salesMonth','salesOperator','salesKind'])$(k).onchange=renderSales;
$('salesReload').onclick=()=>safeAction(refreshSales);
$('exportSales').onclick=()=>safeAction(async()=>{const rows=selectedSales().flatMap(s=>(s.items||[]).map((i,j)=>[s.id,salesDate(s.createdAt),s.operator,s.voided?'取消':'有効',j+1,kinds[i.kind]?.[0],i.s1,i.kind==='set'?i.s2:'',i.qty,itemPrice(i),itemPrice(i)*i.qty,j===0?s.total:'',j===0?s.cash:'',j===0?s.change:'',JSON.stringify(s.allocations||{})]));downloadCsv('kisaki-sales-detail.csv',[['取引ID','日時','担当者','状態','明細番号','商品','香り（単品／化粧水）','クリーム香り（セット）','数量','単価','明細金額','会計合計（先頭行のみ）','預り金','釣銭','会計ロット情報'],...rows])});
function downloadCsv(name,rows){const csv='\ufeff'+rows.map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n');const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
async function refreshProduction(){const list=(await records('production')).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));$('productionTable').innerHTML=table(['製造日','商品','香り','数量','ロット','担当者'],list.map(x=>[esc(x.date),esc(kinds[x.kind][0]),esc(x.scent),x.qty,esc(x.lot),esc(x.operator)]))}
$('productionForm').onsubmit=e=>{e.preventDefault();safeAction(async()=>{const kind=$('prodKind').value,scent=$('prodScent').value,qty=Number($('prodQty').value),date=$('prodDate').value,lot=$('prodLot').value.trim(),operator=$('prodOperator').value.trim();if(!validQty(qty)||!lot||lot.includes('/')||!operator||!date)throw Error('入力を確認してください');const k=id(kind,scent),l=lotId(kind,scent,lot);await transact(async tx=>{const [inv,lotDoc]=await Promise.all([tx.get(doc(db,'inventory',k)),tx.get(doc(db,'lots',l))]);if(lotDoc.exists()&&lotDoc.data().date!==date)throw Error('同一ロット番号の製造日が異なります');if((inv.data()?.qty||0)+qty>99999)throw Error('在庫上限超過');tx.set(doc(db,'inventory',k),{qty:(inv.data()?.qty||0)+qty,stockKey:k});tx.set(doc(db,'lots',l),{stockKey:k,kind,scent,lot,date:lotDoc.data()?.date||date,qty:(lotDoc.data()?.qty||0)+qty});tx.set(doc(collection(db,'production')),{date,kind,scent,qty,lot,operator,createdAt:now()})});$('prodQty').value='';notice('製造を登録しました');await refreshProduction()})};
const coTypes={delivery:'納品',sale:'販売報告',return:'返品'};
let coPrices=new Map();
const coPriceRef=store=>doc(db,'consignment','price-'+encodeURIComponent(store));
const coInput=(k,s,t='')=>`<input type="number" min="0" max="9999" step="1" value="0" data-co-kind="${k}" data-co-s1="${s}" data-co-s2="${t}" aria-label="${kinds[k][0]} ${s} ${t}">`;
$('coGrid').innerHTML=table(['香り','化粧水','クリーム'],scents.map(s=>[s,coInput('lotion',s),coInput('cream',s)]));
$('coSets').innerHTML=table(['化粧水＼クリーム',...scents],scents.map(s=>[s,...scents.map(t=>coInput('set',s,t))]));
$('coPriceGrid').innerHTML=table(['商品','店頭売価','委託単価'],Object.keys(kinds).map(k=>[kinds[k][0],...['retail','net'].map(p=>`<input id="co-${k}-${p}" type="number" min="0" max="999999" step="1" required>`)]));
function coGuard(){if(!logged||!canWrite||!protectedAccess)throw Error('管理者認証が必要です');ensureOnline()}
function coLoadPrices(){const p=coPrices.get($('priceStore').value.trim());for(const k of Object.keys(kinds))for(const f of ['retail','net'])$('co-'+k+'-'+f).value=p?.[k]?.[f]??''}
$('priceStore').onchange=coLoadPrices;
$('coStore').onchange=()=>{$('priceStore').value=$('coStore').value;coLoadPrices();coPreview()};
$('coPriceForm').onsubmit=e=>{e.preventDefault();safeAction(async()=>{coGuard();const store=$('priceStore').value.trim();if(!store)throw Error('店舗名を入力してください');const prices={};for(const k of Object.keys(kinds)){const a=$('co-'+k+'-retail'),b=$('co-'+k+'-net');const retail=Number(a.value),net=Number(b.value);if(!a.value||!b.value||!Number.isSafeInteger(retail)||!Number.isSafeInteger(net)||net<0||retail<net||retail>999999)throw Error('価格を確認してください');prices[k]={retail,net}}await setDoc(coPriceRef(store),{type:'price',store,prices,createdAt:now()});$('coStore').value=store;await refreshConsignment();notice('店舗別価格を保存しました')})};
function coItems(){return [...$('consignForm').querySelectorAll('[data-co-kind]')].map(x=>({kind:x.dataset.coKind,s1:x.dataset.coS1,s2:x.dataset.coS2,qty:Number(x.value)})).filter(x=>x.qty!==0)}
function coPreview(){const items=coItems(),p=coPrices.get($('coStore').value.trim());$('coPreview').textContent=$('coType').value==='sale'?(p?'店頭売上 '+yen(items.reduce((n,i)=>n+i.qty*p[i.kind].retail,0))+' ／ 委託売上 '+yen(items.reduce((n,i)=>n+i.qty*p[i.kind].net,0)):'販売報告前に店舗別価格を設定してください'):'合計 '+Object.values(required(items)).reduce((a,b)=>a+b,0)+'個（容器数）'}
$('consignForm').oninput=coPreview;
async function refreshConsignment(){const [stocks,events,payments]=await Promise.all(['storeStock','consignment','payments'].map(records));coPrices=new Map(events.filter(x=>x.type==='price').map(x=>[x.store,x.prices]));const history=events.filter(x=>x.type!=='price');const stores=[...new Set([...stocks,...events,...payments].map(x=>x.store).filter(Boolean))].sort();$('coStores').innerHTML=stores.map(s=>`<option value="${esc(s)}"></option>`).join('');const sum=(rows,f)=>rows.reduce((n,x)=>n+Number(x[f]||0),0);$('coTable').innerHTML='<h3>店舗別精算状況</h3>'+table(['店舗','委託売上','入金','未入金'],stores.map(s=>{const a=sum(history.filter(x=>x.store===s&&x.type==='sale'&&!x.voided),'amount'),b=sum(payments.filter(x=>x.store===s),'amount');return [esc(s),yen(a),yen(b),yen(a-b)]}))+'<h3>店舗別在庫</h3>'+table(['店舗','商品・香り','ロット','残数'],stocks.filter(x=>x.qty>0).map(x=>[esc(x.store),esc(x.stockKey),esc(x.lot),x.qty]))+'<h3>取引履歴</h3>'+table(['日付','店舗','区分','明細','委託売上','店頭売上','店舗取り分','操作'],history.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).map((x,i)=>[esc(x.date),esc(x.store),coTypes[x.type]||esc(x.type),x.items?x.items.map(i=>esc(itemLabel(i))+' ×'+i.qty).join('<br>'):esc(x.stockKey)+' ×'+x.qty,yen(x.amount||0),x.retailAmount==null?'—':yen(x.retailAmount),x.retailAmount==null?'—':yen(x.retailAmount-x.amount),x.voided?'取消済':x.allocations?`<button data-co-void="${i}">取消</button>`:'旧記録']));$('coTable').querySelectorAll('[data-co-void]').forEach(b=>b.onclick=()=>safeAction(()=>coVoid(history[Number(b.dataset.coVoid)])));$('paymentTable').innerHTML=table(['日付','店舗','入金額'],payments.map(x=>[esc(x.date),esc(x.store),yen(x.amount)]));coPreview()}
async function coApply(store,type,items,date,note){coGuard();if(!store||!date||!coTypes[type]||!items.length||items.some(i=>!validQty(i.qty)||i.qty>9999))throw Error('店舗・日付・数量を確認してください');const needs=required(items),keys=Object.keys(needs),delivery=type==='delivery';const source=await records(delivery?'lots':'storeStock');const candidates=source.filter(x=>keys.includes(x.stockKey)&&(delivery||x.store===store)&&x.qty>0);const ref=doc(collection(db,'consignment'));await transact(async tx=>{const price=type==='sale'?(await tx.get(coPriceRef(store))).data()?.prices:null;if(type==='sale'&&!price)throw Error('店舗別価格を設定してください');const allocations=[];const refs=new Map();const add=(r)=>refs.set(r.path,r);for(const k of keys)add(doc(db,'inventory',k));for(const x of candidates){const [k,s]=x.stockKey.split('|');add(doc(db,'lots',lotId(k,s,x.lot)));add(doc(db,'storeStock',storeId(store,k,s,x.lot)))}const snaps=await Promise.all([...refs.values()].map(r=>tx.get(r)));const data=new Map(snaps.map(s=>[s.ref.path,s.data()]));const writes=new Map();const get=r=>writes.get(r.path)?.data??data.get(r.path);const put=(r,d)=>writes.set(r.path,{r,data:d});for(const key of keys){const [k,s]=key.split('|');let left=needs[key];const inv=doc(db,'inventory',key);const iv=get(inv)?.qty||0;if(delivery&&iv<left)throw Error(key+' 自社在庫不足');for(const x of candidates.filter(x=>x.stockKey===key).sort((a,b)=>{const ar=doc(db,'lots',lotId(k,s,a.lot)),br=doc(db,'lots',lotId(k,s,b.lot));return String(get(ar)?.date||'').localeCompare(String(get(br)?.date||''))||a.lot.localeCompare(b.lot)})){const lr=doc(db,'lots',lotId(k,s,x.lot)),sr=doc(db,'storeStock',storeId(store,k,s,x.lot)),l=get(lr),shop=get(sr);const n=Math.min(left,Number((delivery?l:shop)?.qty||0));if(n<=0)continue;if(!l)throw Error('製造ロットが存在しません');const d=delivery?n:-n;put(sr,{store,stockKey:key,kind:k,scent:s,lot:x.lot,qty:(shop?.qty||0)+d});if(type!=='sale')put(lr,{...l,qty:l.qty-d});allocations.push({stockKey:key,lot:x.lot,qty:n});left-=n;if(!left)break}if(left)throw Error(key+' ロット在庫不足');if(type!=='sale')put(inv,{stockKey:key,qty:iv+(delivery?-needs[key]:needs[key])})}for(const {r,data:d} of writes.values()){if(!Number.isSafeInteger(d.qty)||d.qty<0||d.qty>99999)throw Error('在庫数量が不正です');tx.set(r,d)}const lines=items.map(i=>({...i,...(price?{retailPrice:price[i.kind].retail,netPrice:price[i.kind].net}:{})}));const amount=lines.reduce((n,i)=>n+i.qty*(i.netPrice||0),0),retailAmount=lines.reduce((n,i)=>n+i.qty*(i.retailPrice||0),0);tx.set(ref,{store,type,items:lines,allocations,date,note,amount,retailAmount,createdAt:now(),voided:false})})}
$('consignForm').onsubmit=e=>{e.preventDefault();safeAction(async()=>{if(busy)return;const button=$('coSubmit');if(button.disabled)return;button.disabled=true;try{const items=coItems();await coApply($('coStore').value.trim(),$('coType').value,items,$('coDate').value,$('coNote').value.trim());$('consignForm').querySelectorAll('[data-co-kind]').forEach(x=>x.value='0');await refreshConsignment();notice('一括登録しました')}finally{button.disabled=false}})};
async function coVoid(row){coGuard();if(!confirm('この一括取引を取り消しますか？'))return;await transact(async tx=>{const ref=doc(db,'consignment',row.id),snap=await tx.get(ref),x=snap.data();if(!x||x.voided||!x.allocations)throw Error('取消できません');const changes=new Map();function change(r,n){const a=changes.get(r.path)||{r,n:0};a.n+=n;changes.set(r.path,a)}for(const a of x.allocations){const [k,s]=a.stockKey.split('|'),d=x.type==='delivery'?-a.qty:a.qty;change(doc(db,'storeStock',storeId(x.store,k,s,a.lot)),d);if(x.type!=='sale'){change(doc(db,'inventory',a.stockKey),-d);change(doc(db,'lots',lotId(k,s,a.lot)),-d)}}const list=[...changes.values()],ss=await Promise.all(list.map(a=>tx.get(a.r)));list.forEach((a,i)=>{const old=ss[i].data();const qty=(old?.qty||0)+a.n;if(!old||qty<0||qty>99999)throw Error('在庫不足のため取消できません');tx.update(a.r,{qty})});tx.update(ref,{voided:true,voidedAt:now()})});await refreshConsignment();notice('取引を取り消しました')}
$('paymentForm').onsubmit=e=>{e.preventDefault();safeAction(async()=>{const store=$('payStore').value.trim(),date=$('payDate').value,amount=Number($('payAmount').value),note=$('payNote').value.trim();if(!store||!date||!validQty(amount)&&!(Number.isSafeInteger(amount)&&amount>0&&amount<1e9))throw Error('入力を確認してください');await setDoc(doc(collection(db,'payments')),{store,date,amount,note,createdAt:now()});notice('入金を保存しました');await refreshConsignment()})};
async function refreshExpenses(){const list=(await records('expenses')).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));const payers = new Map();
  for (const expense of list.filter(row => !row.paid)) {
    if (!payers.has(expense.payer)) payers.set(expense.payer, []);
    payers.get(expense.payer).push(expense);
  }
  const payerRows = [...payers];
  $('payerTable').innerHTML = table(['立替者', '未精算額', '操作'], payerRows.map(([payer, entries], index) =>
    [esc(payer), yen(entries.reduce((total, row) => total + row.amount, 0)),
      '<button data-settle="' + index + '">まとめて精算済みにする</button>']));
  $('payerTable').querySelectorAll('[data-settle]').forEach(button => {
    button.onclick = () => safeAction(async () => {
      const [payer, entries] = payerRows[Number(button.dataset.settle)];
      if (!confirm(payer + 'の表示中の立替 ' + entries.length + '件を精算済みにしますか？')) return;
      const refs = entries.map(entry => doc(db, 'expenses', entry.id));
      await transact(async tx => {
        const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
        for (const snapshot of snapshots) {
          if (snapshot.exists() && !snapshot.data().paid) {
            tx.update(snapshot.ref, {paid: true, paidAt: now()});
          }
        }
      });
      await refreshExpenses();
      notice('立替経費を精算済みにしました');
    });
  });
  $('expenseSummary').innerHTML=`<p>経費合計：${yen(list.reduce((n,x)=>n+x.amount,0))} ／ 未精算：${yen(list.filter(x=>!x.paid).reduce((n,x)=>n+x.amount,0))}</p>`;$('expenseTable').innerHTML=table(['日付','区分','内容','立替者','金額','状態','操作'],list.map(x=>[esc(x.date),esc(x.category),esc(x.description),esc(x.payer),yen(x.amount),x.paid?'精算済':'未精算',x.paid?'—':`<button data-paid="${esc(x.id)}">精算済にする</button>`]));$('expenseTable').querySelectorAll('[data-paid]').forEach(b=>b.onclick=()=>safeAction(async()=>{if(!confirm('精算済みにしますか？'))return;await updateDoc(doc(db,'expenses',b.dataset.paid),{paid:true,paidAt:now()});await refreshExpenses()}))}
$('expenseForm').onsubmit=e=>{e.preventDefault();safeAction(async()=>{const date=$('exDate').value,category=$('exCategory').value,description=$('exDescription').value.trim(),payer=$('exPayer').value.trim(),amount=Number($('exAmount').value),paid=$('exPaid').value==='true';if(!date||!description||!payer||!Number.isSafeInteger(amount)||amount<1||amount>99999999)throw Error('入力を確認してください');await setDoc(doc(collection(db,'expenses')),{date,category,description,payer,amount,paid,createdAt:now()});$('exDescription').value='';$('exAmount').value='';notice('経費を保存しました');await refreshExpenses()})};
async function refreshOperators(){const list=await records('operators');$('operatorTable').innerHTML=table(['担当者','操作'],list.map(x=>[esc(x.name),`<button data-remove-operator="${esc(x.id)}">削除</button>`]));$('operatorTable').querySelectorAll('[data-remove-operator]').forEach(b=>b.onclick=()=>safeAction(async()=>{if(!confirm('担当者を削除しますか？ 過去の売上は残ります。'))return;await deleteDoc(doc(db,'operators',b.dataset.removeOperator));await refreshOperators()}))}
$('operatorForm').onsubmit=e=>{e.preventDefault();safeAction(async()=>{const name=$('newOperator').value.trim();if(!name||name.length>40)throw Error('担当者名を入力してください');await setDoc(doc(db,'operators',encodeURIComponent(name)),{name});$('newOperator').value='';await refreshOperators()})};
for(const target of ['prodScent'])$(target).innerHTML=scents.map(s=>`<option>${s}</option>`).join('');for(const target of ['prodDate','coDate','payDate','exDate'])$(target).value=today();drawScents();renderCart();
function updateNetworkStatus() {
  const online = navigator.onLine;
  const badge = $('network');
  badge.textContent = online ? '● オンライン' : '● オフライン';
  badge.classList.toggle('is-online', online);
  renderCart();
}
window.addEventListener('online', updateNetworkStatus);
window.addEventListener('offline', updateNetworkStatus);
updateNetworkStatus();

const clockFormat = new Intl.DateTimeFormat('ja-JP', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  timeZone: 'Asia/Tokyo'
});
function updateRegisterClock() {
  const current = new Date();
  const clock = $('registerClock');
  clock.textContent = clockFormat.format(current);
  clock.dateTime = current.toISOString();
}
updateRegisterClock();
setInterval(updateRegisterClock, 1000);



// 管理者向けの全データJSONバックアップ。秘密情報（ログインパスワード）は含まない。
$('exportAll').onclick=()=>safeAction(async()=>{
 if(!protectedAccess||!logged)throw Error('管理者認証が必要です');
 const snapshot={format:'kisaki-backup-v1',exportedAt:now(),project:config.projectId,data:{}};
 for(const name of tables)snapshot.data[name]=await records(name);
 const blob=new Blob([JSON.stringify(snapshot,null,2)],{type:'application/json;charset=utf-8'});
 const url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download='kisaki-backup-'+today()+'.json';document.body.append(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),30000);notice('バックアップファイルを作成しました。安全な場所に保管してください。');
});

// 通信断による結果不明の取引を確認。存在すれば二重販売せず確定済みとして復旧する。
$('checkPending').onclick = () => safeAction(async () => {
  if (!pendingCheckout || checkoutInFlight) return;
  ensureOnline();
  checkoutInFlight = true;
  renderCart();
  try {
    const checkout = pendingCheckout;
    const snap = await getDocFromServer(doc(db, 'sales', checkout.id));
    if (!snap.exists()) {
      notice('会計記録が見つかりません。同じ取引IDで再試行できます。');
      return;
    }
    const sale = snap.data();
    if (sale.createdBy !== checkout.createdBy || sale.total !== checkout.total) {
      throw Error('取引IDの内容が一致しません');
    }
    finishCheckout('会計済みを確認しました。取引ID：' + checkout.id);
    await refreshPos();
  } finally {
    checkoutInFlight = false;
  }
});