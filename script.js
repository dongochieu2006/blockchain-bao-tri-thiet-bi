// ============================================================
// 1. Máy ảo Ethereum cục bộ. Thư viện và bytecode ở cuối tệp.
// Hai tài khoản sau chỉ dùng thử, không dùng với tài sản thật.
// ============================================================
async function createLedger(start) {
  const { createVM, buildBlock, Mainnet, createCustomCommon, createBlock,
    createLegacyTx, createAccount, createAddressFromPrivateKey, bytesToHex,
    hexToBytes, Interface, id, ZeroHash } = ChainTools;
  const common = createCustomCommon({chainId:31337}, Mainnet, {hardfork:'cancun'});
  const vm = await createVM({common});
  const signers = ['admin', 'tech'].map(label => {
    const key = hexToBytes(id('Nhom 7 / Live Server / local demo only / ' + label));
    return {key, address:createAddressFromPrivateKey(key)};
  });
  for (const {address} of signers) {
    await vm.stateManager.putAccount(address, createAccount({balance:10n ** 24n}));
  }
  let parent = createBlock({header:{
    timestamp:BigInt(start-3), gasLimit:30000000n,
    baseFeePerGas:1000000000n, stateRoot:await vm.stateManager.getStateRoot()
  }}, {common});
  let contract;
  const abi = new Interface(artifact.abi);
  const blocks = [];
  // Mỗi giao dịch được ký và thực thi trong một khối. Chỉ nhận khối thành công.
  async function send(who, name, params, timestamp, title) {
    const {key,address} = signers[who];
    const account = await vm.stateManager.getAccount(address);
    const data = name ? abi.encodeFunctionData(name,params) : artifact.bytecode;
    const tx = createLegacyTx({
      nonce:account.nonce, gasLimit:3000000n, gasPrice:2000000000n, to:contract, data
    },{common}).sign(key);
    const builder = await buildBlock(vm,{parentBlock:parent,headerData:{timestamp:BigInt(timestamp)},
      blockOpts:{putBlockIntoBlockchain:false}});
    let result;
    try {
      result = await builder.addTransaction(tx);
      if (result.execResult.exceptionError) {
        const error = abi.makeError(bytesToHex(result.execResult.returnValue),{data});
        throw new Error(error.reason || 'Giao dịch bị từ chối.');
      }
    } catch (err) { await builder.revert(); throw err; }
    const built = await builder.build();
    parent = built.block;
    if (!contract) contract = result.createdAddress;
    const b = {title, number:Number(parent.header.number), time:timestamp,
      gas:Number(result.totalGasSpent), tx:bytesToHex(tx.hash()), sender:address.toString(),
      hash:bytesToHex(parent.hash()), previous:bytesToHex(parent.header.parentHash),
      root:bytesToHex(parent.header.stateRoot), method:name || 'constructor'};
    blocks.push(b);
    return b;
  }
  // Truy vấn không ghi dữ liệu. Khôi phục cả nonce của tài khoản gọi.
  async function read(name, ...params) {
    await vm.stateManager.checkpoint();
    try {
      const result = await vm.evm.runCall({to:contract, caller:signers[0].address,
        data:hexToBytes(abi.encodeFunctionData(name,params)),isStatic:true,block:parent});
      if (result.execResult.exceptionError) throw new Error('Không đọc được hợp đồng.');
      return abi.decodeFunctionResult(name,result.execResult.returnValue);
    } finally { await vm.stateManager.revert(); }
  }
  await send(0,null,[],start-2,'Triển khai Maintenance');
  await send(0,'grantRole',[id('TECH'),signers[1].address.toString()],start-1,'Cấp quyền kỹ thuật viên');
  return {send,read,blocks,address:contract.toString()};
}


// ============================================================
// 2. Dữ liệu và nghiệp vụ bảo trì. Mở index.html bằng Live Server.
// Không có API bên ngoài. Máy ảo được dựng lại từ nhật ký đã lưu.
// ============================================================
const $ = s => document.querySelector(s);
const esc = x => String(x ?? '').replace(/[&<>"']/g,c=>({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[c]));
const OLD_KEY = 'cntt4k25.maintenance.v1';
const DAY = 86400;
const now = () => Math.floor(Date.now()/1000);
const iso = t => new Date((t+7*3600)*1000).toISOString().slice(0,10);
const displayDate = t => t ? iso(t).split('-').reverse().join('/') : '—';
const displayTime = t => new Date(t*1000).toLocaleTimeString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'});
const atNine = date => Date.parse(date+'T09:00:00+07:00')/1000;
const number = n => n.toLocaleString('vi-VN');
const stateInfo = {
  none:['Chưa có lịch','gray'], ok:['Còn hạn','green'],
  soon:['Sắp đến hạn','amber'], due:['Đến hạn','red']
};
function state(due) {
  if (!due) return 'none';
  const remaining = atNine(iso(due))-atNine(iso(now()));
  return remaining<=0?'due':remaining<=7*DAY?'soon':'ok';
}
function ensure(ok,message) { if(!ok) throw new Error(message); }
function clean(s,limit=160) {
  ensure(typeof s==='string' && s.trim(), 'Hãy điền đủ các trường bắt buộc.');
  ensure(s.length<=limit,'Nội dung quá dài.');
  return s.trim().normalize('NFC');
}
function code(s) {
  const result=clean(s).toUpperCase();
  ensure(/^[A-Z0-9-]{1,32}$/.test(result),'Mã chỉ gồm chữ cái không dấu, số và dấu gạch ngang, tối đa 32 ký tự.');
  return result;
}
function normalize(p) {
  ensure(Number.isSafeInteger(p.at) && p.at>0 && p.at<=now(), 'Thời điểm thực hiện phải là thời điểm đã qua.');
  return {id:code(p.id),ticket:code(p.ticket),at:p.at,unit:clean(p.unit),work:clean(p.work),part:clean(p.part,600),...(p.extra?{extra:p.extra}:{})};
}
// Cùng sáu trường, thứ tự và kiểu ABI với scripts/core.js trong bản Hardhat.
function digest(p) {
  const {id,keccak256,AbiCoder}=ChainTools;
  const base=keccak256(AbiCoder.defaultAbiCoder().encode(
    ['bytes32','bytes32','uint64','string','string','string'],
    [id(p.id),id(p.ticket),p.at,p.unit,p.work,p.part]
  ));
  // Phiếu mới khóa cả thông tin kỹ thuật viên, chi phí và vật tư. Phiếu cũ giữ nguyên cấu trúc.
  return p.extra ? keccak256(AbiCoder.defaultAbiCoder().encode(['bytes32','string'],[base,JSON.stringify(p.extra)])) : base;
}
function demoState() {
  // Lần mở đầu dùng dữ liệu giống báo cáo vào 16/12/2026.
  // Các ngày mẫu dịch theo ngày khởi tạo để vẫn có đủ trạng thái khi demo sau này.
  const today = atNine(iso(now()));
  const start = now()-20;
  const asset = (id,name,cycle) => ({type:'asset',id,name,cycle});
  const record = (id,ticket,days,work,part) => ({
    type:'record',id,ticket,at:today-days*DAY,unit:'Tổ kỹ thuật A',work,part
  });
  const events = [
    asset('MC-01','Máy chiếu phòng A301',30),
    asset('PC-02','Máy tính phòng B204',90),
    asset('IN-03','Máy in văn phòng',60),
    record('MC-01','BT-001',97,'Vệ sinh đường gió','Lưới lọc F1'),
    record('MC-01','BT-002',25,'Thay bộ lọc bụi','Lưới lọc F2'),
    record('PC-02','BT-003',137,'Vệ sinh quạt','Không thay')
  ];
  return {version:1,start,events:events.map((e,i)=>({...e,time:start+i}))};
}
const errors={
  DUP_ASSET:'Mã thiết bị đã tồn tại. Hãy kiểm tra danh sách.',
  DUP_TICKET:'Mã phiếu đã tồn tại. Hãy kiểm tra lịch sử hoặc dùng mã mới.',
  BAD_TIME:'Thời điểm thực hiện phải sau lần bảo trì gần nhất và không ở tương lai.',
  UNKNOWN:'Thiết bị chưa được đăng ký.', BAD_ASSET:'Chu kỳ phải từ 1 đến 3.650 ngày.'
};
function errorText(e) { return errors[e.message] || e.message || 'Không thực hiện được thao tác.'; }

// Mỗi mục nhật ký ứng với đúng một giao dịch. Khi nạp lại, tính lại và so khớp mã khối.
async function applyEvent(ctx,event,replay=false) {
  const {assets,ledger,rows,log} = ctx;
  const time = event.time;
  ensure(Number.isSafeInteger(time) && time>ledger.blocks.at(-1).time && time<=now()+3600,'Thời điểm ghi chưa hợp lệ.');
  const id = code(event.id), key = ChainTools.id(id);
  let block, entry;
  if(event.type==='asset') {
    const name = clean(event.name,60), cycle=event.cycle;
    ensure(Number.isInteger(cycle) && cycle>=1 && cycle<=3650,errors.BAD_ASSET);
    block = await ledger.send(0,'register',[key,cycle],time,'Đăng ký '+id);
    assets.set(id,{id,name,cycle,due:0,records:[]});
    entry={type:'asset',id,name,cycle};
  } else {
    ensure(event.type==='record' && assets.has(id),errors.UNKNOWN);
    const p=normalize(event), hash=digest(p), asset=assets.get(id);
    const args = [key,ChainTools.id(p.ticket),hash,p.at];
    block = await ledger.send(1,'append',args,time,'Ghi phiếu '+p.ticket);
    const index=asset.records.length;
    const [stored]=await ledger.read('get',key,index);
    ensure(stored.digest===hash && Number(stored.performed)===p.at,'Bản ghi và biên nhận không khớp.');
    const row={...p,index,digest:stored.digest,block,...(event.proof?{proof:event.proof}:{})};
    asset.records.push(row);
    rows.push(row);
    asset.due=Number((await ledger.read('due',key))[0]);
    entry={type:'record',...p,...(event.proof?{proof:event.proof}:{})};
  }
  if(replay) ensure(event.hash===block.hash,'Dữ liệu chưa khớp với sổ bảo trì.');
  log.events.push({...entry,time,hash:block.hash});
}
function serialize(log) {
  return JSON.stringify({...log,checksum:ChainTools.id(JSON.stringify(log))});
}
async function loadLedger(data,check=true) {
  ensure(data && data.version===1 && Number.isSafeInteger(data.start) && data.start>3 &&
    data.start<=now()+3600 && Array.isArray(data.events),'Sổ bảo trì không đúng định dạng.');
  if(check) {
    const {version,start,events,checksum}=data;
    ensure(checksum===ChainTools.id(JSON.stringify({version,start,events})),
      'Dữ liệu đã thay đổi ngoài ứng dụng. Hãy kiểm tra lại sổ.');
  }
  const ledger=await createLedger(data.start);
  const ctx={ledger,assets:new Map(),rows:[],log:{version:1,start:data.start,events:[]}};
  for(const [i,event] of data.events.entries()){
    if(data.events.length>36&&i%12===0)await progress('Đang mở sổ bảo trì',i,data.events.length);
    await applyEvent(ctx,event,check);
  }
  return ctx;
}

// Sổ cục bộ. Ghi phiếu, trừ tồn kho và đóng công việc trong cùng một lần lưu.
const KEY='cntt4k25.maintenance.v2';
const PENDING_KEY=KEY+'.hardhatPending';
const getPending=()=>{const v=localStorage.getItem(PENDING_KEY);return v?JSON.parse(v):null;};
let recoveringPending=false;
let ctx,ops,lastSaved=null,busy=false,problem=false,toastTimer;
let page='overview',selected='',query='',filter='',personFilter='',day='',month='',report={};
let previous=null,weekOffset=0;
const role=()=>$('#role').value;
const admin=()=>['admin','both'].includes(role());
const writeAccess=()=>admin()||role()==='tech';
const requireWrite=(manager=false)=>ensure(manager?admin():writeAccess(),'Vai trò hiện tại không được phép thực hiện thao tác này.');
const today=()=>iso(now());
const shift=(d,n)=>iso(atNine(d)+n*DAY);
const dateText=d=>d?d.split('-').reverse().join('/'):'—';
const dayDiff=d=>Math.round((atNine(d)-atNine(today()))/DAY);
const dateTime=t=>displayDate(t)+' · '+displayTime(t);
const money=v=>number(v)+' ₫';
const sum=(list,get)=>list.reduce((n,x)=>n+get(x),0);
const materials=p=>sum(p.extra?.lines||[],x=>x.price*x.qty);
const total=p=>materials(p)+(p.extra?.labor||0);
const cost=p=>p.extra?money(total(p)):'Chưa ghi';
const job=id=>ops.jobs.find(x=>x.id===id);
const part=id=>ops.parts.find(x=>x.id===id);
const tech=id=>ops.people.find(x=>x.id===id);
const ticket=id=>ctx.rows.find(x=>x.ticket===id);
const profile=id=>ops.profiles.find(x=>x.id===id)||{};
const assets=()=>[...ctx.assets.values()];
const active=()=>assets().filter(a=>!profile(a.id).paused);
const pending=j=>!['done','cancel'].includes(j.status);
const openJobs=()=>ops.jobs.filter(pending);
const lowStock=()=>ops.parts.filter(s=>s.qty<=s.min);
const isLate=j=>pending(j)&&j.date<today();
const currentStatus=a=>profile(a.id).paused?'paused':state(a.due);
const jobStates={waiting:['Chờ phân công','amber'],ready:['Đã phân công','blue'],doing:['Đang xử lý','green'],done:['Hoàn tất','gray'],cancel:['Đã hủy','gray']};
const kinds={repair:'Sửa chữa',routine:'Bảo trì định kỳ',inspect:'Kiểm tra'};
const priority={high:'Khẩn cấp',normal:'Bình thường',low:'Thấp'};
const dueList=()=>active().filter(a=>['soon','due'].includes(state(a.due))).sort((a,b)=>a.due-b.due);
const jobSort=(a,b)=>Number(!pending(a))-Number(!pending(b))||Number(b.priority==='high')-Number(a.priority==='high')||a.date.localeCompare(b.date)||b.id.localeCompare(a.id);
function sequence(prefix,list) {
  const ids=new Set(list);let n=1;
  while(ids.has(prefix+String(n).padStart(3,'0')))n++;
  return prefix+String(n).padStart(3,'0');
}
function integer(x,max=999999999,min=0){
  const n=Number(x);
  ensure(String(x).trim()!==''&&Number.isSafeInteger(n)&&n>=min&&n<=max,'Số nhập phải là số nguyên từ '+number(min)+' đến '+number(max)+'.');
  return n;
}
function dateOK(d) {
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(atNine(d))&&iso(atNine(d))===d&&d>='1970-01-01'&&d<='9998-12-31','Ngày không hợp lệ.');
  return d;
}
function newOps(){
  const people=[['Nguyễn Minh Anh','Điện tử, máy chiếu'],['Trần Hoàng Nam','Máy tính, mạng'],['Lê Phương Linh','Máy in, văn phòng']].map(([name,skill],i)=>({id:'KT-0'+(i+1),name,skill,unit:'Tổ kỹ thuật '+(i===2?'B':'A'),phone:'',active:true}));
  const parts=[['LK-01','Lưới lọc F2','Cái',7,3,120000],['LK-02','Quạt tản nhiệt','Cái',3,2,180000],
    ['LK-03','Hộp mực 12A','Hộp',5,2,340000],['LK-04','Cáp HDMI 2 m','Sợi',8,3,95000],
    ['LK-05','Ổ SSD 512 GB','Ổ',2,2,850000],['LK-06','Keo tản nhiệt','Tuýp',5,1,60000]]
    .map(([id,name,unit,qty,min,price])=>({id,name,unit,qty,min,price}));
  return {profiles:[],people,parts,moves:[],jobs:[],loans:[],handoffs:[]};
}
function persist(){
  ensure(localStorage.getItem(KEY)===lastSaved,'Dữ liệu đã đổi ở thẻ khác. Tải lại trang để tiếp tục.');
  const data={version:2,book:JSON.parse(serialize(ctx.log)),ops};
  const text=JSON.stringify({...data,check:ChainTools.id(JSON.stringify(data))});
  localStorage.setItem(KEY,text);
  lastSaved=text;
}
async function openStore(){
  lastSaved=localStorage.getItem(KEY);
  if(lastSaved!==null){
    const {version,book,ops:db,check}=JSON.parse(lastSaved);
    ensure(version===2&&check===ChainTools.id(JSON.stringify({version,book,ops:db})),'Dữ liệu đã thay đổi ngoài ứng dụng. Không thể mở sổ.');
    ops=db;ctx=await loadLedger(book);
  }else{
    const old=localStorage.getItem(OLD_KEY);
    ops=newOps();
    // Giữ nguyên mọi phiếu của phiên bản đầu, kể cả phiếu chưa có dữ liệu chi phí.
    if(old!==null)ctx=await loadLedger(JSON.parse(old));
    else ctx=await loadLedger(firstBook(),false);
  }
  await extendCampus();
}
async function change(fn,manager=false){
  requireWrite(manager);
  ensure(!getPending()||recoveringPending,'Có phiếu đang chờ xử lý. Hãy dùng nút Khôi phục phiếu chờ trước.');
  const before=structuredClone(ops), len=ctx.ledger.blocks.length;
  try{
    ensure(localStorage.getItem(KEY)===lastSaved,'Dữ liệu đã đổi ở thẻ khác. Tải lại trang trước khi ghi.');
    await fn();persist();
  }catch(err){
    ops=before;
    if(len!==ctx.ledger.blocks.length)ctx=await loadLedger(JSON.parse(lastSaved).book);
    throw err;
  }
}
const commit=e=>applyEvent(ctx,{...e,time:Math.max(now(),ctx.ledger.blocks.at(-1).time+1)});


// Bộ dữ liệu thực hành cho phòng thiết bị. Tên, máy lẻ và chứng từ đều là mẫu.
// Chỉ bổ sung một lần. Không cấp lại mã đã dùng hoặc sửa giao dịch cũ.
const CAMPUS_VERSION='hp-campus-01';
function firstBook(){
  const book=demoState();
  book.start=now()-240;
  const base=[['KT-01',75000],['KT-01',90000,'LK-01'],['KT-02',110000]];
  book.events.forEach((e,i)=>{
    e.time=book.start+i;
    if(e.type!=='record')return;
    const [staff,labor,sku]=base[i-3],t=tech(staff),s=part(sku);
    const lines=s?[{id:s.id,name:s.name,unit:s.unit,price:s.price,qty:1}]:[];
    if(s)s.qty--;
    e.extra={techId:t.id,tech:t.name,kind:s?'repair':'routine',job:'',labor,lines};
  });
  return book;
}
async function extendCampus(){
  if(ops.campus?.version===CAMPUS_VERSION)return;
  const initial=now(),date=iso(initial);
  const when=(ago,hour=9,minute=0)=>atNine(date)-ago*DAY+(hour-9)*3600+minute*60;
  const future=offset=>shift(date,offset);
  const pad=(n,len=2)=>String(n).padStart(len,'0');
  function ids(taken){
    const used=new Set(taken.map(x=>String(x).toUpperCase()));
    return wanted=>{
      let id=wanted,n=1;
      while(used.has(id))id=wanted+'-'+(++n);
      used.add(id);return id;
    };
  }
  const assetKey=ids([...ctx.assets.keys()]),staffKey=ids(ops.people.map(p=>p.id)),
    itemKey=ids(ops.parts.map(p=>p.id)),serialKey=ids(ops.profiles.map(p=>p.serial||'')),
    ticketKey=ids(ctx.rows.map(t=>t.ticket)),jobKey=ids(ops.jobs.map(j=>j.id)),
    loanKeyFor=ids(ops.loans.map(l=>l.id)),handoffKey=ids(ops.handoffs.map(h=>h.id));
  const newAssets=[],records=[],jobs=[],handoffs=[],loans=[],people=[],stock=[];
  const technicians=[
    ['Nguyễn Minh Anh','Điện tử, máy chiếu','Tổ kỹ thuật A'],
    ['Trần Hoàng Nam','Máy tính, mạng','Tổ kỹ thuật A'],
    ['Lê Phương Linh','Máy in, văn phòng','Tổ kỹ thuật B'],
    ['Phạm Quốc Bảo','Laptop, ổ lưu trữ','Tổ máy tính'],
    ['Vũ Thu Hằng','Máy chiếu, màn hình','Tổ trình chiếu'],
    ['Đặng Tuấn Kiệt','Âm thanh, micro','Tổ hội trường'],
    ['Bùi Thanh Tâm','Điều hòa, thông gió','Tổ điện lạnh'],
    ['Đỗ Trọng Nghĩa','Wi-Fi, thiết bị mạng','Tổ hạ tầng'],
    ['Hoàng Khánh Ly','Máy in, máy quét','Tổ văn phòng'],
    ['Ngô Quang Huy','Nguồn điện, UPS','Tổ cơ điện'],
    ['Mai Bảo Ngọc','Camera, ghi hình','Tổ đa phương tiện'],
    ['Trịnh Thế Dũng','Máy trạm đồ họa','Tổ máy tính']
  ];
  technicians.forEach(([name,skill,unit],i)=>{
    const key='KT-'+pad(i+1),original=tech(key);
    // Bảo toàn mọi số liên hệ, tên và trạng thái mà người dùng đã nhập.
    if(i<3&&original?.name===name&&original.active&&original.skill===skill&&original.unit===unit){
      if(!original.phone)original.phone='Máy lẻ '+(201+i);
      people.push(original);
    }else{
      const p={id:staffKey(key),name,skill,unit,phone:'Máy lẻ '+(201+i),active:i!==11};
      people.push(p);ops.people.push(p);
    }
  });
  // Mức tồn mục tiêu sau khi đã xuất kho cho các phiếu mẫu.
  const catalog=[
    ['Thanh RAM DDR4 8 GB','Thanh',9,3,425000],
    ['Pin laptop 52 Wh','Viên',3,3,950000],
    ['Bộ sạc USB-C 65 W','Bộ',7,2,480000],
    ['Bàn phím USB','Cái',15,4,185000],
    ['Chuột quang có dây','Cái',22,5,98000],
    ['Cáp mạng Cat6 3 m','Sợi',16,6,45000],
    ['Đầu mạng RJ45 Cat6','Đầu',65,20,3500],
    ['Nguồn PoE 48 V','Bộ',4,2,345000],
    ['Bóng đèn máy chiếu 225 W','Bóng',1,2,1780000],
    ['Cáp HDMI 5 m','Sợi',8,3,155000],
    ['Điều khiển máy chiếu','Cái',6,2,210000],
    ['Bộ trống máy in','Bộ',5,2,420000],
    ['Cao su kéo giấy','Bộ',11,4,95000],
    ['Mực laser 85A','Hộp',9,3,325000],
    ['Tấm lọc bụi dàn lạnh','Tấm',9,3,120000],
    ['Ống thoát nước điều hòa','Mét',20,5,32000],
    ['Pin sạc AA','Viên',18,6,55000],
    ['Dây tín hiệu XLR 5 m','Sợi',5,2,195000],
    ['Cáp âm thanh 3,5 mm','Sợi',9,3,75000],
    ['Ắc quy UPS 12 V 7 Ah','Bình',2,2,395000],
    ['Thẻ nhớ SD 128 GB','Thẻ',6,2,365000],
    ['Cáp USB-C 1 m','Sợi',12,4,115000],
    ['Con lăn máy quét','Bộ',4,2,285000],
    ['Bộ nguồn màn hình 19 V','Bộ',0,1,375000]
  ];
  catalog.forEach(([name,unit,qty,min,price],i)=>{
    const s={id:itemKey('LK-'+pad(i+7)),name,unit,qty,min,price};
    ops.parts.push(s);stock[i+7]=s;
  });
  const owners=['Phạm Thu Trang','Đinh Quốc Khánh','Trần Ngọc Lan','Nguyễn Đức Thành','Bùi Thảo Vy','Hoàng Văn Tùng','Lý Diệu Linh','Dương Khắc Minh','Vũ Phương Mai','Ngô Hồng Sơn','Lê Bích Ngọc','Phan Anh Kiệt','Đỗ Hải Yến','Hồ Mạnh Cường','Cao Thùy Dung','Đặng Nhật Anh'];
  const borrowers=['Lê Nhật Minh','Bùi Hà My','Nguyễn Tường Vy','Hoàng Đức Long','Trần Thanh Trúc','Đoàn Ngọc Quang','Hà Gia Bảo','Đỗ Hải Anh','Vũ Lan Hương','Phạm Tuấn Phong','Tạ Khánh Ngân','Trịnh Bảo Châu','Võ Anh Thư','Ngô Trung Kiên','Đinh Hữu Nam','Lê Quỳnh Chi','Đào Minh Tâm','Lưu Việt Hoàng','Cao Đình Phúc','Đặng Mai Anh','Đỗ Quang Vinh','Phan Kim Dung','Nguyễn Phúc An','Trần Khắc Việt','Vũ Thu Huyền','Bùi Hải Đăng','Lê Nhã Phương','Hồ Thái Minh','Ngô Khánh An','Võ Ngọc Hà','Đinh Mai Trang','Trần Gia Hưng'];
  const departments=['Khoa CNTT','Phòng đào tạo','Trung tâm ngoại ngữ','Khoa kinh tế','Thư viện','Đoàn thanh niên','Phòng khảo thí','Khoa sư phạm'];
  // Mỗi dòng tương ứng một máy. Hai lần bảo trì gần nhất có nội dung và vật tư riêng.
  // Mã, tên, nơi quản lý, chu kỳ, số ngày từ lần cuối, KTV, việc trước, việc gần nhất, mã vật tư, số lượng, nghìn đồng tiền công.
  const equipment=[
    ['LT-09','Laptop Dell Latitude 5420','Phòng thực hành A202',90,12,4,'Làm sạch quạt và kiểm tra ổ lưu trữ','Thay pin bị chai, đo lại thời lượng dùng',8,1,180],
    ['PC-10','Máy tính Dell OptiPlex 7090','Phòng máy B201',60,64,2,'Kiểm tra bộ nguồn và vệ sinh thùng máy','Nâng dung lượng bộ nhớ lên 16 GB',7,2,120],
    ['IN-11','Máy in HP LaserJet P1102','Phòng khảo thí',30,25,3,'Căn lề khay giấy và in thử hai mặt thủ công','Thay hộp mực và kiểm tra độ đậm',20,1,65],
    ['MC-12','Máy chiếu Epson EB-X06','Kho thiết bị A',60,21,1,'Vệ sinh thấu kính, kiểm tra độ nét','Thay cáp tín hiệu và căn chỉnh khung hình',16,1,105],
    ['DH-13','Điều hòa Daikin 18.000 BTU','Giảng đường A401',90,94,7,'Kiểm tra nước ngưng và nhiệt độ gió ra','Rửa dàn lạnh và thay tấm lọc bụi',21,2,290],
    ['WF-14','Bộ phát Wi-Fi UniFi U6 Lite','Sảnh thư viện',90,79,8,'Đo vùng phủ sóng sau khi bố trí lại bàn đọc','Thay nguồn PoE và kiểm tra kết nối',14,1,160],
    ['AM-15','Micro không dây UHF đôi','Hội trường lớn',45,8,6,'Thử khoảng cách thu và chỉnh âm lượng','Thay bộ pin sạc cho hai tay micro',23,4,85],
    ['MQ-16','Máy quét Canon DR-C225','Phòng lưu trữ',60,58,9,'Vệ sinh mặt kính và thử quét hai mặt','Thay con lăn cấp giấy, quét thử 50 trang',29,1,135],
    ['UPS-17','Bộ lưu điện APC 1000 VA','Phòng máy chủ',120,110,10,'Kiểm tra tải và ghi thời gian lưu điện','Thay cặp ắc quy và kiểm tra tải',26,2,280],
    ['MH-18','Màn hình LG 24 inch','Phòng đồ họa C202',90,17,5,'Hiệu chỉnh độ sáng và cân bằng màu','Thay bộ nguồn ngoài bị chập chờn',30,1,115],
    ['LT-19','Laptop HP ProBook 440','Trung tâm ngoại ngữ',90,19,4,'Đo thời lượng pin khi họp trực tuyến','Đổi sạc USB-C và thử sạc nhanh',9,1,75],
    ['MA-20','Máy ảnh Canon EOS M50','Phòng truyền thông',60,28,11,'Vệ sinh cảm biến và kiểm tra lấy nét','Đổi thẻ nhớ, thử quay liên tục 30 phút',27,1,140],
    ['IN-21','Máy in Brother HL-L2321D','Phòng tài vụ',45,46,9,'Kiểm tra độ lệch bản in hai mặt','Thay trống in, kiểm tra vệt mờ',18,1,145],
    ['PC-22','Máy trạm đồ họa Precision 3650','Phòng đồ họa C201',60,53,12,'Kiểm tra nhiệt độ khi dựng hình','Nâng cấp bộ nhớ cho máy trạm',7,2,170],
    ['SW-23','Bộ chuyển mạch 24 cổng','Tủ mạng B2',120,105,8,'Đo tốc độ từng cổng tại tủ mạng','Bấm lại bốn đầu mạng lỗi tiếp xúc',13,4,125],
    ['MC-24','Máy chiếu BenQ MX550','Phòng hội thảo B101',60,60,5,'Làm sạch lưới lọc và thử tín hiệu HDMI','Thay bóng chiếu và đo độ sáng',15,1,270],
    ['TL-25','Máy tính bảng Galaxy Tab S8','Thư viện số',60,14,4,'Kiểm tra bút cảm ứng, hiệu chỉnh màn hình','Thay dây sạc bị gãy đầu nối',28,1,60],
    ['DH-26','Điều hòa Panasonic 12.000 BTU','Phòng nghiên cứu C305',90,74,7,'Kiểm tra lưu lượng gió và quạt dàn lạnh','Thay đoạn ống thoát nước bị nứt',22,3,240],
    ['LA-27','Loa kéo di động 300 W','Kho văn nghệ',45,13,6,'Thử pin và kiểm tra kết nối Bluetooth','Thay dây âm thanh, thử lại cổng AUX',25,1,85],
    ['PC-28','Máy tính Lenovo ThinkCentre','Phòng đọc tầng 2',60,27,2,'Kiểm tra ổ cứng và làm sạch khe tản nhiệt','Đổi bàn phím và kiểm tra các phím chức năng',10,1,55],
    ['MH-29','Màn hình tương tác 65 inch','Phòng học thông minh A102',90,88,5,'Căn chỉnh điểm chạm và thử bút viết','Thay cáp trình chiếu từ bục giảng',16,1,165],
    ['IN-30','Máy in Canon LBP 2900','Văn phòng khoa CNTT',30,9,3,'Vệ sinh trục ép và khay giấy','Thay cao su kéo giấy, thử in 30 trang',19,1,95],
    ['LT-31','Laptop Asus ExpertBook B1','Phòng đào tạo',90,34,4,'Vệ sinh hệ thống tản nhiệt và kiểm tra pin','Nâng cấp bộ nhớ cho phần mềm thống kê',7,1,110],
    ['MC-32','Máy chiếu ViewSonic PA503','Giảng đường B301',60,56,1,'Kiểm tra cổng HDMI và độ nét các góc','Thay điều khiển, thử chuyển nguồn vào',17,1,65],
    ['AM-33','Bàn trộn âm thanh 12 kênh','Phòng thu âm',60,44,6,'Chạy thử từng kênh và cân mức âm','Thay hai dây tín hiệu micro',24,2,175],
    ['WF-34','Bộ phát Wi-Fi Aruba AP-505','Phòng tự học C103',90,83,8,'Kiểm tra kết nối đồng thời 30 máy','Đổi dây mạng tại điểm phát sóng',12,1,95],
    ['UPS-35','Bộ lưu điện Santak 650 VA','Phòng hành chính',120,82,10,'Vệ sinh khe gió, kiểm tra điện áp ra','Thay ắc quy và chạy thử khi mất điện',26,1,165],
    ['MA-36','Máy quay Sony FDR-AX43','Trung tâm học liệu',60,24,11,'Kiểm tra lấy nét và chống rung','Thay thẻ nhớ dùng cho quay bài giảng',27,1,130],
    ['PC-37','Máy tính HP ProDesk 400','Phòng máy C104',45,39,2,'Kiểm tra cổng USB và cập nhật trình điều khiển','Thay chuột lỗi nút bấm',11,1,55],
    ['LT-38','Laptop Lenovo ThinkPad E14','Kho thiết bị B',90,11,4,'Thử webcam, loa và micro tích hợp','Đổi bộ sạc sau khi nhận lại máy',9,1,80],
    ['TL-39','Máy tính bảng iPad Air','Phòng thực hành ngoại ngữ',60,20,4,'Đánh giá pin và độ nhạy cảm ứng','Đổi cáp sạc, kiểm tra truyền dữ liệu',28,1,55],
    ['AM-40','Bộ micro hội nghị để bàn','Phòng họp A105',45,30,6,'Cân âm lượng giữa các vị trí ngồi','Thay dây tín hiệu cho micro chủ tọa',24,1,135]
  ];
  const machines=equipment.map(([raw,name,location,cycle,ago,worker,oldWork,work,sku,qty,labor],i)=>{
    const id=assetKey(raw),owner=owners[(i*7+2)%owners.length];
    const serial=serialKey('HP-TB-'+String(2101+i));
    const warranty=future([150,24,258,-56,342,69,178,410,98,215,88,389][i%12]);
    ops.profiles.push({id,location,owner,serial,warranty,paused:i===31});
    newAssets.push({type:'asset',id,name,cycle});
    return {id,name,cycle,ago,worker:people[worker-1],oldWork,work,sku,qty,labor:labor*1000,owner,location,serial};
  });
  // Các mã mẫu gốc có thể tồn tại từ phiên bản chỉ có ba thiết bị.
  // Không thay vị trí, người giữ hay lịch sử nếu máy đã có thông tin riêng.
  const roots=demoState().events.filter(e=>e.type==='asset');
  const legacy=[];
  for(const [i,e] of roots.entries()){
    const a=ctx.assets.get(e.id);
    if(!a||a.name!==e.name||a.cycle!==e.cycle||ops.profiles.some(f=>f.id===a.id)||
      ops.loans.some(l=>l.asset===a.id)||ops.handoffs.some(h=>h.asset===a.id)||ops.jobs.some(j=>j.asset===a.id))continue;
    const given=['BT-001,BT-002','BT-003',''][i];
    if(a.records.map(p=>p.ticket).join(',')!==given)continue;
    const f={id:a.id,location:['A301','B204','Văn phòng khoa'][i],owner:owners[i],serial:serialKey('HP-TB-'+(2001+i)),warranty:future([116,67,210][i])};
    ops.profiles.push(f);legacy[i]=f;
  }



  // Chứng từ bàn giao có thứ tự trước sau, khớp với đơn vị đang quản lý.
  function transfer(f,ago,from,fromPlace,to,place,note){
    handoffs.push({asset:f.id,from,fromPlace,to,place,at:when(ago,9+handoffs.length%6,15),condition:'Hoạt động tốt',note});
  }
  const locations=['Phòng học A204','Kho học liệu','Phòng thực hành C301','Văn phòng khoa'];
  machines.forEach((m,i)=>{
    const second=i%4===1,prior=owners[(i*7+3)%owners.length],previous=locations[Math.floor(i/4)%4];
    transfer(m,327-i*2,'Tổ tiếp nhận','Kho trung tâm',second?prior:m.owner,second?previous:m.location,
      'Kiểm tra số sê-ri '+m.serial+' và phụ kiện trước khi đưa vào sử dụng.');
    if(second)transfer(m,i===29?195:5+i,prior,previous,m.owner,m.location,'Điều chuyển theo lịch sử dụng phòng học và nhu cầu của đơn vị.');
  });
  legacy.forEach((f,i)=>transfer(f,245+i*5,'Tổ tiếp nhận','Kho trung tâm',f.owner,f.location,'Bàn giao thiết bị và dây nguồn. Đã kiểm tra vận hành.'));
  handoffs.sort((a,b)=>a.at-b.at);
  handoffs.forEach((h,i)=>h.id=handoffKey('BG-'+(101+i)));
  const moveId=()=>jobKey('CV-'+(101+jobs.length));
  function service(id,at,person,work,kind,labor,lines=[],withJob=true){
    const ticket=ticketKey('BT-'+(101+records.length)),job=withJob?moveId():'';
    if(job)jobs.push({id:job,asset:id,title:work,kind,date:iso(at),priority:kind==='repair'?'normal':'low',status:'done',
      techId:person.id,note:'Đã chạy thử và bàn giao lại cho đơn vị sử dụng.',ticket,
      log:[{t:at-2*DAY,text:'Tiếp nhận yêu cầu · '+dateText(iso(at))},
           {t:at-DAY,text:'Phân công · '+person.name},{t:at-3600,text:'Bắt đầu xử lý'},{t:at,text:'Hoàn tất · '+ticket}]});
    const materials=lines.map(([sku,qty])=>{
      const s=stock[sku];
      return {id:s.id,name:s.name,price:s.price,unit:s.unit,qty};
    });
    const extra={techId:person.id,tech:person.name,kind,job,labor,lines:materials};
    records.push({type:'record',id,ticket,at,work,unit:person.unit,
      part:materials.map(l=>l.name+' × '+l.qty).join(', ')||'Không thay',extra});
    return job;
  }
  machines.forEach((m,i)=>{
    const older=m.ago+m.cycle+(i%5)-2;
    if(i===0)service(m.id,when(197,13,30),m.worker,'Kiểm tra màn hình, bàn phím và cổng USB-C','inspect',90000,[],false);
    service(m.id,when(older,10+i%6,20),m.worker,m.oldWork,i%3?'routine':'inspect',65000+10000*(i%9),[],i%4===0);
    m.job=service(m.id,when(m.ago,11+i%5,10),m.worker,m.work,'repair',m.labor,[[m.sku,m.qty]]);
  });
  if(legacy[1]&&ctx.assets.get('PC-02').records.at(-1).at<when(36,10)){
    service('PC-02',when(36,10),people[1],'Đổi bộ bàn phím và chuột tại bàn giảng viên','repair',90000,[[10,1],[11,1]]);
  }
  if(legacy[2])service('IN-03',when(54,14),people[2],'Vệ sinh hộp quang và căn chỉnh đường giấy','routine',125000);
  // Mỗi phiếu xuất liên kết với đúng một lần bảo trì. Không trừ vào vật tư do người dùng nhập.
  const suppliers=['Kho vật tư cơ sở 1','Trung tâm tin học','Tổ mua sắm thiết bị','Kho học liệu'];
  stock.forEach((s,i)=>{
    const issued=sum(records,p=>sum(p.extra.lines.filter(l=>l.id===s.id),l=>l.qty));
    const recent=Math.floor(s.qty/2);
    ops.moves.push({id:s.id,source:suppliers[i%4],price:s.price,at:when(355-i,10),qty:issued+s.qty-recent});
    if(recent)ops.moves.push({id:s.id,source:'Nhập bổ sung · '+suppliers[(i+1)%4],price:s.price,at:when(1+i%16,14),qty:recent});
  });
  for(const seed of newOps().parts){
    const s=part(seed.id);
    if(s?.name!==seed.name||s.price!==seed.price||ops.moves.some(x=>x.id===s.id))continue;
    const issued=sum(ctx.rows,p=>sum((p.extra?.lines||[]).filter(l=>l.id===s.id),l=>l.qty));
    if(issued+s.qty===seed.qty)ops.moves.push({id:s.id,source:'Tồn đầu kỳ · Phòng thiết bị',price:s.price,at:when(367,8),qty:seed.qty});
  }
  const usage=[
    [0,'Thực hành lập trình nhóm'],[3,'Trình chiếu báo cáo chuyên đề'],[6,'Điều phối buổi tọa đàm'],
    [10,'Nhập kết quả kiểm tra'],[11,'Chụp ảnh tư liệu cho bản tin'],[16,'Khảo sát mức độ hài lòng'],
    [18,'Phục vụ hoạt động ngoại khóa'],[22,'Thuyết trình đồ án'],[23,'Chiếu học liệu tại phòng dự phòng'],
    [27,'Ghi hình bài giảng'],[29,'Hỗ trợ chấm thi thực hành'],[30,'Thử học liệu tương tác']
  ];
  function borrow(i,ago,deadline,returned,renewed,broken=false){
    const [index,reason]=usage[i%usage.length],m=machines[index];
    const id=loanKeyFor('MT-'+(101+loans.length));
    const l={id,asset:m.id,borrower:borrowers[i],org:departments[(i*3)%8],contact:'Máy lẻ '+(310+i),reason,
      at:when(ago,8,30),deadline:future(deadline),owner:m.owner,place:m.location,condition:'Hoạt động tốt, đủ phụ kiện',extensions:[]};
    if(renewed)l.extensions.push({at:when(ago-1,13,45),old:future(deadline-2),date:l.deadline,note:'Lịch sử dụng phòng học kéo dài thêm hai ngày.'});
    if(returned){
      Object.assign(l,{backAt:when(returned,16),receiver:m.owner,outcome:broken?'Hỏng, cần sửa':'Hoạt động tốt',
        returnNote:broken?'Bộ sạc không cấp điện ổn định. Chuyển tổ máy tính kiểm tra.':'Đã kiểm tra hoạt động và thu đủ phụ kiện.'});
      if(broken){
        l.job=m.job;
        const linked=jobs.find(j=>j.id===m.job);
        linked.note='Nhận máy từ phiếu '+l.id+'. Đã thử bộ sạc mới và bàn giao lại.';
        linked.priority='high';
      }
    }
    loans.push(l);
  }
  // Hai lượt đã trả cho mỗi máy di động, tránh ngày thực hiện bảo trì.
  for(let i=0;i<24;i++){
    const m=machines[usage[i%12][0]];
    let ago=i<12?151-3*i:76-3*(i-12);
    const broken=i===22;
    if(broken)ago=m.ago+8;
    while(records.some(p=>p.id===m.id&&p.at>=when(ago,0)&&p.at<when(ago-6,0)))ago+=7;
    borrow(i,ago,-ago+4,ago-(i%5===0?5:4),i%4===1,broken);
  }
  // Hạn trả trải từ quá hạn, đến hôm nay đến trong tuần tới.
  [-3,-1,0,1,3,5,9].forEach((limit,i)=>borrow(24+i,7-i%4,limit,0,i===2||i===4));
  const upcoming=[
    [1,'Máy khởi động chậm khi mở phần mềm thực hành','repair','doing',0,2,'high','Đã ghi nhận lỗi tại bàn số 6, kiểm tra tình trạng ổ đĩa.'],
    [4,'Xử lý tình trạng nhỏ nước ở cửa gió','repair','doing',-1,7,'high','Phòng trống vào buổi chiều.'],
    [12,'Xử lý vệt đen dọc mép bản in','repair','waiting',0,0,'high','Đã lưu bản in lỗi để so sánh.'],
    [2,'Kiểm tra mực và vệ sinh cụm sấy','routine','ready',5,3,'normal','In thử 10 trang sau khi vệ sinh.'],
    [5,'Đo lại vùng phủ Wi-Fi tại các bàn sát cửa','inspect','ready',11,8,'normal','Đối chiếu kết quả giờ cao điểm.'],
    [7,'Hiệu chỉnh tốc độ cuốn giấy hai mặt','routine','ready',2,9,'normal','Kiểm tra khay nạp tự động.'],
    [8,'Kiểm tra thời gian lưu điện dưới tải','inspect','ready',10,10,'normal','Phối hợp với cán bộ phòng máy chủ.'],
    [9,'Màn hình chớp sau khi bật nguồn','repair','waiting',1,0,'normal','Kiểm tra bộ nguồn và dây tín hiệu.'],
    [13,'Đo nhiệt độ máy trạm khi dựng mô hình','inspect','ready',7,2,'low','Thử trên bộ dữ liệu thực hành đồ họa.'],
    [14,'Kiểm tra các cổng kết nối ở tủ mạng B2','routine','ready',15,8,'low','Ghi nhãn các dây còn thiếu.'],
    [15,'Vệ sinh bộ lọc và cân chỉnh màu sắc','routine','doing',0,5,'normal','Kiểm tra trước buổi hội thảo.'],
    [17,'Kiểm tra lưu lượng nước ngưng','routine','ready',16,7,'normal','Đã hẹn cán bộ mở phòng.'],
    [20,'Căn chỉnh cảm ứng góc dưới bên phải','routine','ready',2,5,'normal','Kiểm tra lại với cả hai bút.'],
    [22,'Cổng USB bên trái tiếp xúc kém','repair','ready',1,4,'high','Đã thử với hai thiết bị ngoại vi.'],
    [23,'Vệ sinh cụm quang và đo độ sáng','routine','ready',4,1,'normal','Ưu tiên khung giờ nghỉ giữa hai ca.'],
    [24,'Kiểm tra độ nhiễu của kênh micro số 3','inspect','ready',6,6,'normal','Thử thu và nghe lại mẫu âm.'],
    [25,'Kiểm tra kết nối mạng tại khu tự học','inspect','waiting',7,0,'low','Kiểm tra khi phòng có trên 20 máy kết nối.'],
    [28,'Đánh giá tình trạng ổ lưu trữ','routine','ready',6,2,'normal','Ghi nhận dung lượng còn trống.'],
    [29,'Kiểm tra lại pin sau khi thay sạc','inspect','ready',3,4,'normal','Đối chiếu với phiếu sửa chữa gần nhất.'],
    [19,'Đổi lịch kiểm tra thiết bị phòng đọc','inspect','cancel',-6,2,'low','Trùng lịch thi cuối kỳ.'],
    [26,'Kiểm tra bổ sung bộ lưu điện','inspect','cancel',-9,10,'low','Đơn vị đã xác nhận thiết bị hoạt động bình thường.']
  ];
  for(const [index,title,kind,status,offset,n,priority,note] of upcoming){
    const id=moveId(),person=people[n-1],asset=machines[index].id,scheduled=future(offset);
    const at=when(4+Math.max(0,-offset),9,index);
    const log=[{t:at,text:'Tiếp nhận · Hẹn ngày '+dateText(scheduled)}];
    if(person)log.push({t:at+3600,text:'Phân công · '+person.name});
    if(status==='doing')log.push({t:Math.min(initial-1200,when(-offset,8,30)),text:'Bắt đầu xử lý · '+person.name});
    if(status==='cancel')log.push({t:at+DAY,text:'Hủy · '+note});
    jobs.push({id,asset,title,kind,date:scheduled,priority,status,techId:person?.id||'',note,log});
  }
  // Ghi theo trình tự thời gian trên hợp đồng cục bộ. Chỉ lưu sau khi tất cả đã thành công.
  records.sort((a,b)=>a.at-b.at);
  const events=[...newAssets,...records];
  const start=Math.max(ctx.ledger.blocks.at(-1).time+1,initial-events.length-1);
  for(const [i,event] of events.entries()){
    if(i%8===0)await progress('Đang thêm dữ liệu mẫu',i,events.length);
    await applyEvent(ctx,{...event,time:start+i});
  }
  ops.handoffs.push(...handoffs);
  ops.loans.push(...loans);
  ops.jobs.push(...jobs);
  ops.campus={version:CAMPUS_VERSION,date,assets:newAssets.map(a=>a.id),tickets:records.map(p=>p.ticket)};
  persist();
}
async function progress(title,n,total){
  const el=$('#main .loading');
  if(!el)return;
  el.innerHTML='<span class="loader"></span>'+esc(title)+' · '+Math.floor(100*n/total)+'%';
  await new Promise(done=>setTimeout(done,0));
}



// 3. Biểu tượng SVG và các thành phần giao diện.
// ============================================================
const paths = {
  layers:'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  monitor:'M4 3h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V5q0-2 2-2M12 17v4M7 21h10',
  box:'m12 2 9 5v10l-9 5-9-5V7l9-5ZM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5',
  file:'M14 2H5v20h14V7ZM14 2v6h5M8 12h8m-8 4h5',
  database:'M3 6c0-5 18-5 18 0s-18 5-18 0Zm0 0v12c0 5 18 5 18 0V6M3 12c0 5 18 5 18 0',
  book:'M12 5C8 2 4 3 2 4v15c3-1 7-1 10 2 3-3 7-3 10-2V4c-2-1-6-2-10 1v16',
  moon:'M21 13A9 9 0 1 1 11 3a7.5 7.5 0 0 0 10 10Z',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  user:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2c0-6 16-6 16 0v2',
  plus:'M12 5v14M5 12h14', close:'M5 5l14 14M19 5 5 19',menu:'M3 6h18M3 12h18M3 18h18',
  right:'m9 6 6 6-6 6', arrow:'M3 12h18m-7-7 7 7-7 7', back:'M21 12H3m7-7-7 7 7 7',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  calendar:'M4 5h16q1 0 1 1v14H3V6q0-1 1-1M8 3v4m8-4v4M3 10h18M8 15h1m4 0h2',
  alert:'M12 4 2 21h20L12 4ZM12 10v5m0 3v.1',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
  check:'M12 2 3 6v6c0 5 5 8 9 10 4-2 9-5 9-10V6l-9-4ZM8 12l3 3 5-6',
  printer:'M6 8V3h12v5M6 17H2V9h20v8h-4M6 14h12v7H6zM18 11h1',
  projector:'M3 6h18v12H3zM6 18v2m12-2v2M17 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0M6 11h2m-2 3h2',
  scan:'M4 10 7 4l13 6M3 13h18v6H3zM7 16h2',
  down:'M12 3v12m-5-5 5 5 5-5M4 15v6h16v-6',up:'M12 15V3m-5 5 5-5 5 5M4 15v6h16v-6',
  redo:'M3 11a9 9 0 1 1 2 7M3 5v6h6', copy:'M8 8h13v13H8zM16 5V3H3v13h2',
  link:'M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2M14 11a4 4 0 0 0-6 0l-4 4a4 4 0 1 0 6 6l2-2'
};
const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="${paths[key]}"/></svg>`;
function button(action,text,key='',style='secondary',value='') {
  return `<button type="button" class="${style}" data-act="${action}" data-val="${esc(value)}">${key?icon(key):''}${esc(text)}</button>`;
}
function badge(a) {
  const [label,cls] = stateInfo[state(a.due)];
  return `<span class="badge ${cls}">${label}</span>`;
}
function pict(a) {
  const n=a.name.toLowerCase();
  return n.includes('chiếu')?'projector':n.includes('in ')?'printer':n.includes('quét')?'scan':'monitor';
}
function heading(title,hint,actions='') {
  return `<div class="headline"><div><h1>${esc(title)}</h1><p>${esc(hint)}</p></div><div class="actions">${actions}</div></div>`;
}
const empty = (title,hint) => `<div class="empty"><b>${esc(title)}</b>${esc(hint)}</div>`;
const fold = s => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('đ','d');
const contains = text => fold(text).includes(fold(query.trim()));
function table(labels,lines) {
  if(!lines.length) return empty('Không có kết quả','Thử tìm với từ khóa khác hoặc bỏ bộ lọc.');
  return `<div class="table-wrap"><table><thead><tr>${labels.map(x=>`<th scope="col">${x}</th>`).join('')}</tr></thead>
    <tbody>${lines.map(line=>`<tr>${line.map((x,i)=>`<td${i>0 && i<line.length-1 && labels[i] && !x.includes('badge')?` data-label="${labels[i]}"`:''}>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
function toast(msg) {
  $('#toast').textContent=msg;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').textContent='',4200);
}
function dialog(title,content) {
  const box=$('#modal');
  box.innerHTML=`<div class="head"><h2 id="modal-title">${esc(title)}</h2>${button('close','','close','icon')}</div>${content}`;
  $('#modal .icon').setAttribute('aria-label','Đóng');
  box.className=''; if(!box.open)box.showModal();
  box.scrollTop=0;
  box.querySelector('input:not([readonly]):not([type=hidden]),select:not([disabled]),textarea')?.focus();
}
const closeBox=()=>$('#modal').close();
function footer(label,img='check',danger=false) {
  return `<p id="error" class="error" role="alert"></p><footer>${button('close','Đóng')}<button type="submit" class="${danger?'danger':'primary'}">${icon(img)}${label}</button></footer>`;
}
function input(name,label,value='',attrs='',wide=false) {
  return `<label class="${wide?'wide':''}">${label}<input required name="${name}" value="${esc(value)}" ${attrs}></label>`;
}
function reportError(err) {
  const message=errorText(err);
  if($('#modal').open) {
    let el=$('#error');
    if(!el) {
      el=document.createElement('p'); el.className='error'; el.id='error'; $('#modal .body').append(el);
    }
    el.textContent=message;
    if(getPending()&&!$('#recover-in-dialog'))el.insertAdjacentHTML('afterend','<div id="recover-in-dialog" class="callout">Có yêu cầu ghi phiếu cần kiểm tra lại. '+button('recoverPending','Khôi phục phiếu chờ','redo')+'</div>');
    el.scrollIntoView({block:'nearest'});
  } else toast(message);
}
async function task(fn) {
  if(busy)return;
  busy=true;
  const submit=$('#modal [type=submit]');
  if(submit)submit.disabled=true;
  try { await fn(); }
  catch(err) { reportError(err); }
  finally { busy=false; if(submit)submit.disabled=false; }
}
function theme(value) {
  document.documentElement.dataset.theme=value;
  $('#theme').innerHTML=icon(value==='dark'?'sun':'moon');
}

// Điều hướng và thành phần dùng chung
Object.assign(paths,{
  wrench:'M14 6a6 6 0 0 0-7 7L2 18a2.8 2.8 0 0 0 4 4l6-6a6 6 0 0 0 7-8l-4 4-3-3 4-4Z',
  team:'M15 21v-3a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v3M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 4q6 3 0 7m1 4q4 1 4 6',
  jobs:'M8 5H4v16h16V5h-4M8 3h8v5H8zM8 14l3 3 5-6',
  chart:'M3 3v18h18M7 16v-5m5 5V5m5 11V8',
  bell:'M18 9a6 6 0 1 0-12 0c0 5-3 6-3 8h18c0-2-3-3-3-8M10 20q2 3 4 0M12 2v1',
  edit:'M16 4l4 4M4 16 17 3a2.8 2.8 0 0 1 4 4L8 20l-5 1 1-5ZM12 21h9',
  swap:'M3 8h18l-5-5M21 16H3l5 5',handoff:'M3 13v8h4v-8H3ZM7 14l4-3h6q3 2 0 4h-5m5 0 4-2q3 1 0 4l-7 4-7-2M8 3h9v5H8z',
  left:'m15 6-6 6 6 6',pin:'M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  tick:'M4 12l5 5L20 6',cash:'M2 5h20v14H2zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0M5 12h1m12 0h1',
  trash:'M3 6h18M6 6l1 15h10l1-15M9 6V3h6v3M10 10v7m4-7v7'
});
const names={overview:'Tổng quan',lookup:'Tra cứu',assets:'Danh sách thiết bị',history:'Hồ sơ thiết bị',loans:'Mượn trả',handoffs:'Bàn giao',jobs:'Công việc',records:'Phiếu bảo trì',stock:'Kho linh kiện',team:'Kỹ thuật viên',calendar:'Lịch bảo trì',report:'Báo cáo chi phí'};
const liveLoan=id=>ops.loans.find(l=>l.asset===id&&!l.backAt);
const lateLoan=l=>!l.backAt&&l.deadline<today();
const loanKey=l=>l.backAt?'returned':lateLoan(l)?'late':'out';
const loanStates={out:['Đang mượn','blue'],late:['Quá hạn','red'],returned:['Đã trả','green']};
const modeInfo={free:['Sẵn sàng','green'],loaned:['Đang mượn','blue'],fix:['Đang bảo trì','amber'],issue:['Chờ sửa','red'],paused:['Tạm ngưng','gray']};
function mode(id){
  if(profile(id).paused)return 'paused';
  if(liveLoan(id))return 'loaned';
  const list=openJobs().filter(j=>j.asset===id);
  if(list.some(j=>j.status==='doing'))return 'fix';
  return list.some(j=>j.kind==='repair')?'issue':'free';
}
function available(id){return mode(id)==='free';}
const holder=id=>liveLoan(id)?.borrower||profile(id).owner||'Chưa phân công';
const place=id=>liveLoan(id)?.org||profile(id).location||'Chưa ghi vị trí';
const tag=(text,cls='gray')=>`<span class="badge ${cls}">${esc(text)}</span>`;
const labelOf=(item)=>tag(...item);
const only=(s,manager=false)=>(manager?admin():writeAccess())?s:'';
const primary=(act,label,id='',img='plus')=>button(act,label,img,'primary',id);
const link=(act,label,id='',img='')=>button(act,label,img,'history',id);
const textBtn=(act,label,id='')=>button(act,label,'','text',id);
const ico=(act,title,img,v='')=>`<button class="icon" data-act="${act}" data-val="${esc(v)}" title="${esc(title)}" aria-label="${esc(title)}">${icon(img)}</button>`;
const actRow=(...ls)=>`<div class="actions">${ls.join('')}</div>`;
const sub=(s,h='')=>`<b>${esc(s)}</b>${h?`<small>${esc(h)}</small>`:''}`;
const pairs=values=>`<div class="pairs">${values.map(([k,v])=>`<div><small>${esc(k)}</small><b>${esc(v||'—')}</b></div>`).join('')} </div>`;
const assetText=id=>id+' · '+ctx.assets.get(id).name;
const who=id=>`<button class="who" data-act="history" data-val="${id}"><span class="pict">${icon(pict(ctx.assets.get(id)))}</span><span>${sub(ctx.assets.get(id).name,id)}</span></button>`;
const matchAsset=id=>[assetText(id),holder(id),place(id),profile(id).serial,profile(id).owner].join(' ');
const options=(items,value='')=>items.map(([id,label])=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(label)}</option>`).join('');
const optAssets=(a=assets())=>a.map(o=>[o.id,assetText(o.id)]);
const optTech=(list=ops.people)=>list.map(p=>[p.id,p.name]);
const optMap=obj=>Object.entries(obj).map(([k,v])=>[k,Array.isArray(v)?v[0]:v]);
const fSelect=(id,all,items,val)=>`<select id="${id}" aria-label="${all}">${options([['',all],...items],val)}</select>`;
function tools(placeholder,items=[],all='Tất cả trạng thái',extra=''){
  return `<div class="tools"><label class="search">${icon('search')}<input id="q" type="search" aria-label="Tìm kiếm" placeholder="${placeholder}" value="${esc(query)}"></label>
   ${items.length?fSelect('filter',all,items,filter):''}${extra}</div>`;
}
const card=(title,body,actions='',cls='')=>`<section class="card ${cls}"><div class="head"><h2>${title}</h2>${actions}</div>${body}</section>`;
const count=()=>'<span class="count" id="count"></span>';
const result=(list,html)=>{if($('#count'))$('#count').textContent=list.length;return html};
const panel=(title,controls)=>card(title+' '+count(),'<div id="list"></div>',controls,'listing');
const addTicket=(id='')=>only(primary('new','Thêm phiếu',id));
const createJob=(id='')=>only(primary('jobNew','Tạo công việc',id));
const register=()=>only(primary('add','Thêm thiết bị'),true);
const emptyList=(label='Không có kết quả')=>empty(label,query||filter?'Thử thay từ khóa hoặc bộ lọc.':'Chưa có dữ liệu trong mục này.');
function goto(next,id='',f='',person=''){
  if($('#modal').open)closeBox();
  if(next==='history'&&page!=='history')previous={listPage,page,query,filter,personFilter,day,month,report,scroll:scrollY};
  listPage=0;page=next;selected=id;filter=f;personFilter=person;query='';weekOffset=0;
  if(page==='calendar'){day=id||today();month=day.slice(0,7);}
  if(page==='report')report={from:'',to:'',asset:''};
  render();scrollTo(0,0);$('#main').focus({preventScroll:true});
}
function back(){
  if(!previous)return goto('assets');
  ({listPage,page,query,filter,personFilter,day,month,report}=previous);render();scrollTo(0,previous.scroll);
}
function refreshList(){
  const lists={assets:assetTable,loans:loanTable,handoffs:handoffTable,records:recordTable,jobs:jobTable,stock:stockTable,team:teamTable,lookup:lookupList,history:historyList,report:reportBody};
  if($('#list')&&lists[page]){
    $('#list').innerHTML=lists[page]();
    paginateList();
  }
}
function render(){
  document.body.classList.remove('menu');
  $('#crumb').textContent=names[page];$('#date').textContent=displayDate(now());
  $('#n-alerts').textContent=reminders().length||'';
  $('#job-count').textContent=openJobs().length||'';
  $('#loan-count').textContent=ops.loans.filter(lateLoan).length||'';
  document.querySelectorAll('nav button').forEach(el=>{
    const active=el.dataset.page===(page==='history'?'assets':page);
    el.classList.toggle('active',active);
    if(active)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
  });
  const views={overview:home,assets:assetPage,history:historyPage,lookup:lookupPage,loans:loanPage,handoffs:handoffPage,jobs:jobPage,calendar:calendarPage,records:recordPage,stock:stockPage,team:teamPage,report:reportPage};
  $('#main').innerHTML=views[page]();
  if(getPending())$('#main').insertAdjacentHTML('afterbegin','<div class="callout">Có một phiếu đang chờ xác nhận hoặc lưu lại. '+button('recoverPending','Khôi phục phiếu chờ','redo')+'</div>');
  refreshList();
}
function finish(msg,dest='',id=''){
  closeBox();
  if(dest)goto(dest,id);else render();
  toast(msg);
}


// Phân trang sau khi lọc toàn bộ kết quả. Báo cáo và bản in luôn lấy đủ các phiếu.
let listPage=0,limitRows=12;
function paginateList(){
  const el=$('#list');
  if(!el||page==='report')return;
  const rows=[...el.querySelectorAll(':scope > .timeline > button, :scope > .table-wrap > table > tbody > tr')];
  const n=rows.length;
  if(n<=12){listPage=0;return;}
  const size=limitRows||n,pages=Math.ceil(n/size);
  listPage=Math.max(0,Math.min(listPage,pages-1));
  const first=listPage*size,stop=Math.min(n,first+size);
  rows.forEach((row,i)=>{row.hidden=i<first||i>=stop;});
  const pager=document.createElement('div');
  pager.className='pager';
  pager.innerHTML='<small>'+(first+1)+'–'+stop+' trong '+n+'</small><div><select id="limitRows" aria-label="Số dòng mỗi trang">'+
    options([['12','12 dòng'],['24','24 dòng'],['0','Tất cả']],String(limitRows))+'</select>'+
    ico('flip','Trang trước','left','-1')+'<b>'+(listPage+1)+' / '+pages+'</b>'+ico('flip','Trang sau','right','1')+'</div>';
  const [prev,next]=pager.querySelectorAll('button');
  prev.disabled=listPage===0;next.disabled=listPage===pages-1;
  el.append(pager);
}

// Tổng quan, thông báo, lịch tháng
const loansOut=()=>ops.loans.filter(l=>!l.backAt).sort((a,b)=>a.deadline.localeCompare(b.deadline));
const overdue=a=>a.due&&iso(a.due)<today();
const timed=d=>dayDiff(d)<0?'Trễ '+(-dayDiff(d))+' ngày':dayDiff(d)===0?'Hôm nay':dayDiff(d)===1?'Ngày mai':'Còn '+dayDiff(d)+' ngày';
function reminders(){
  const out=[];
  for(const l of loansOut())if(dayDiff(l.deadline)<=3)out.push([l.deadline,'loanView',l.id,lateLoan(l)?'red':'blue','swap',l.borrower+' · '+l.asset,'Hạn trả '+dateText(l.deadline),timed(l.deadline)]);
  for(const j of openJobs())if(j.priority==='high'||j.date<=today())out.push([j.date,'jobView',j.id,j.priority==='high'?'red':'blue','jobs',j.title,j.asset+' · '+(tech(j.techId)?.name||'Chờ phân công'),timed(j.date)]);
  for(const a of dueList())out.push([iso(a.due),'history',a.id,overdue(a)?'red':'amber','calendar',a.name,a.id+' · Hạn bảo trì '+displayDate(a.due),timed(iso(a.due))]);
  for(const a of active()){
    const w=profile(a.id).warranty;
    if(w&&dayDiff(w)>=0&&dayDiff(w)<=30)out.push([w,'history',a.id,'amber','clock',a.name,a.id+' · Hết bảo hành '+dateText(w),timed(w)]);
  }
  for(const s of lowStock())out.push(['9999','stockView',s.id,'amber','box',s.name,s.id+' · Tồn kho thấp','Còn '+s.qty+' '+s.unit.toLowerCase()]);
  return out.sort((a,b)=>a[0].localeCompare(b[0]));
}
function feed(items){
  if(!items.length)return empty('Không có việc cần nhắc','Các mốc sắp tới sẽ xuất hiện tại đây.');
  return `<div class="feed">${items.map(([,act,id,cls,img,title,subline,d])=>`<button data-act="${act}" data-val="${esc(id)}"><i class="pict ${cls}">${icon(img)}</i><span>${sub(title,subline)}</span><strong class="ink-${cls}">${esc(d)}</strong>${icon('right')}</button>`).join('')}</div>`;
}
function kpis(entries){
  return `<div class="stats">${entries.map(([label,n,img,color,go,detail])=>`<button class="card stat" data-act="stat" data-val="${esc(go)}">
    <span>${esc(label)}</span><b>${n}</b><i class="symbol ${color}">${icon(img)}</i><small>${esc(detail)}</small></button>`).join('')}</div>`;
}
function distribution(){
  const colors=['#0a9281','#5688e1','#eba13c','#de6464','#9aa6b4'];
  let last=0;
  const rows=Object.entries(modeInfo).map(([k,[label]],i)=>({k,label,color:colors[i],n:assets().filter(a=>mode(a.id)===k).length}));
  const bg=rows.map(r=>{const start=last;last+=r.n/Math.max(1,assets().length)*100;return r.color+' '+start+'% '+last+'%'}).join(',');
  return `<div class="distribution"><div class="ring" style="background:conic-gradient(${bg})"><span><b>${assets().length}</b><small>Thiết bị</small></span></div>
  <div class="legend">${rows.map(r=>`<button data-act="stat" data-val="assets:${r.k}"><i style="background:${r.color}"></i>${r.label}<b>${r.n}</b></button>`).join('')}</div></div>`;
}
function home(){
  const due=dueList(),out=loansOut(),jobs=openJobs();
  const cards=[
    ['Tổng thiết bị',assets().length,'monitor','green','assets',active().filter(a=>available(a.id)).length+' sẵn sàng sử dụng'],
    ['Đang mượn',out.length,'swap','blue','loans:active',out.filter(lateLoan).length+' phiếu quá hạn'],
    ['Việc cần xử lý',jobs.length,'jobs','amber','jobs:open',jobs.filter(j=>j.priority==='high').length+' việc khẩn cấp'],
    ['Cần bảo trì',due.length,'calendar','red','assets:due',due.filter(overdue).length+' trễ hạn · '+due.filter(a=>!overdue(a)).length+' sắp tới']
  ];
  return heading('Tổng quan thiết bị','Theo dõi bàn giao, mượn trả và lịch bảo trì.',
    only(button('handoffNew','Bàn giao','handoff'),true)+only(primary('loanNew','Cho mượn','','swap'),true))+
    kpis(cards)+`<div class="dash">${card('Cần chú ý',feed(reminders().slice(0,4)),textBtn('alerts','Xem tất cả'))}
    ${card('Tình trạng thiết bị',distribution(),textBtn('go','Danh sách','assets'))}</div>`+
    card('Theo dõi mượn trả',out.length?loanRows(out.slice(0,4)):empty('Không có thiết bị đang mượn','Phiếu mượn mới sẽ xuất hiện ở đây.'),textBtn('go','Xem tất cả','loans'))+
    `<div class="gap"></div>`+card('Công việc sắp tới',jobRows(jobs.sort(jobSort).slice(0,4)),textBtn('stat','Xem tất cả','jobs:open'));
}
function eventsOfMonth(){
  const list=[];
  const add=(d,kind,title,act,id,cls)=>list.push({d,kind,title,act,id,cls});
  for(const a of active())if(a.due)add(iso(a.due),'Hạn bảo trì',assetText(a.id),'history',a.id,overdue(a)?'red':'amber');
  for(const j of openJobs())add(j.date,'Công việc',j.asset+' · '+j.title,'jobView',j.id,'blue');
  for(const l of loansOut())add(l.deadline,'Hạn trả',l.asset+' · '+l.borrower,'loanView',l.id,'purple');
  for(const p of ctx.rows)add(iso(p.at),'Đã bảo trì',p.id+' · '+p.work,'ticketView',p.ticket,'green');
  return list;
}
const moveMonth=(m,delta)=>{const [y,n]=m.split('-').map(Number);return new Date(Date.UTC(y,n-1+delta,1)).toISOString().slice(0,7);};
function calendarPage(){
  const events=eventsOfMonth(),first=month+'-01',padding=(new Date(first).getUTCDay()+6)%7;
  const size=Math.ceil((padding+Number(shift(moveMonth(month,1)+'-01',-1).slice(-2)))/7)*7;
  const cells=Array.from({length:size},(_,i)=>{
    const d=shift(first,i-padding),matches=events.filter(e=>e.d===d);
    return `<button class="day ${d===day?'picked':''} ${d===today()?'today':''} ${d.startsWith(month)?'':'outside'}" data-act="day" data-val="${d}" aria-label="${dateText(d)}, ${matches.length} sự kiện">
      <b>${+d.slice(-2)}</b><div>${matches.slice(0,3).map(e=>`<span class="${e.cls}" title="${esc(e.title)}">${esc(e.title.split(' · ')[0])}</span>`).join('')}${matches.length>3?'<small>+'+(matches.length-3)+'</small>':''}</div></button>`;
  }).join('');
  const chosen=events.filter(e=>e.d===day);
  return heading('Lịch bảo trì','Xem lịch công việc, hạn bảo trì và ngày trả thiết bị.',only(primary('plan','Đặt lịch',day,'calendar')))+
    `<div class="calendar-layout">${card('Tháng '+Number(month.slice(-2))+' năm '+month.slice(0,4),
    `<div class="week">${['T2','T3','T4','T5','T6','T7','CN'].map(s=>'<b>'+s+'</b>').join('')}</div><div class="days">${cells}</div><div class="legend-row">${[['amber','Đến hạn'],['red','Trễ hạn'],['blue','Công việc'],['purple','Trả máy'],['green','Đã bảo trì']].map(([c,t])=>tag(t,c)).join('')}</div>`,
    actRow(ico('move','Tháng trước','left','-1'),button('today','Hôm nay'),ico('move','Tháng tiếp','right','1')))}
    ${card(dateText(day),chosen.length?`<div class="daylist">${chosen.map(e=>`<button data-act="${e.act}" data-val="${e.id}">${tag(e.kind,e.cls)}<span>${esc(e.title)}</span></button>`).join('')}</div>`:empty('Chưa có lịch','Ngày này chưa có sự kiện.'))}</div>`;
}


// Thiết bị, bàn giao, mượn trả và lịch sử tập trung
function assetPage(){
  return heading(names.assets,'Thông tin quản lý, vị trí hiện tại và tình trạng sử dụng.',only(button('handoffNew','Bàn giao','handoff'),true)+register())+
    panel('Thiết bị',tools('Tìm tên, mã, người giữ…',[...optMap(modeInfo),['due','Trễ hạn hoặc sắp đến kỳ'],['past','Trễ hạn bảo trì'],['warranty','Sắp hết bảo hành']]));
}
function assetTable(){
  const list=assets().filter(a=>{
    const w=profile(a.id).warranty;
    return contains(matchAsset(a.id))&&(!filter||mode(a.id)===filter||filter==='due'&&dueList().includes(a)||
      filter==='past'&&!profile(a.id).paused&&overdue(a)||filter==='warranty'&&w&&dayDiff(w)>=0&&dayDiff(w)<=30);
  });
  return result(list,table(['Thiết bị','Người giữ / Vị trí','Trạng thái','Hạn bảo trì','Thao tác'],list.map(a=>[
    who(a.id),sub(holder(a.id),place(a.id)),labelOf(modeInfo[mode(a.id)]),
    profile(a.id).paused?'—':`<b class="${overdue(a)?'ink-red':''}">${displayDate(a.due)}</b><small>Chu kỳ ${a.cycle} ngày</small>`,
    actRow(available(a.id)?only(link('loanNew','Cho mượn',a.id),true):liveLoan(a.id)?only(link('return','Trả máy',liveLoan(a.id).id),true):'',link('history','Hồ sơ',a.id,'right'))
  ])));
}
function loanPage(){
  const out=loansOut();
  return heading('Mượn trả thiết bị',out.length+' đang mượn · '+out.filter(lateLoan).length+' quá hạn · '+(ops.loans.length-out.length)+' đã trả',only(primary('loanNew','Cho mượn','','swap'),true))+
    panel('Phiếu mượn',tools('Tìm mã, người mượn…',[['active','Chưa trả'],...optMap(loanStates)]));
}
function loanRows(list){
  if(!list.length)return emptyList('Chưa có phiếu mượn phù hợp');
  return table(['Thiết bị','Người mượn','Ngày mượn','Hạn trả','Trạng thái','Thao tác'],list.map(l=>[
    who(l.asset),sub(l.borrower,l.org),displayDate(l.at)+`<small>${l.id}</small>`,
    sub(dateText(l.deadline),l.backAt?'Đã trả '+displayDate(l.backAt):timed(l.deadline)),labelOf(loanStates[loanKey(l)]),
    actRow(link('loanView','Chi tiết',l.id),!l.backAt?only(button('return','Trả máy','','secondary compact',l.id),true):'')
  ]));
}
function loanTable(){
  const list=ops.loans.filter(l=>(!filter||loanKey(l)===filter||filter==='active'&&!l.backAt)&&contains([l.id,matchAsset(l.asset),l.borrower,l.org,l.reason,l.contact,l.receiver,l.returnNote,l.outcome].join(' ')))
    .sort((a,b)=>Number(!!a.backAt)-Number(!!b.backAt)||(a.backAt?b.backAt-a.backAt:a.deadline.localeCompare(b.deadline)));
  return result(list,loanRows(list));
}
function handoffPage(){
  return heading('Bàn giao thiết bị','Thay đổi người phụ trách và nơi quản lý thiết bị.',only(primary('handoffNew','Bàn giao','','handoff'),true))+
    panel('Biên bản bàn giao',tools('Tìm người giao, nhận…',optAssets(),'Tất cả thiết bị'));
}
function handoffTable(){
  const list=ops.handoffs.slice().sort((a,b)=>b.at-a.at).filter(h=>(!filter||filter===h.asset)&&contains([h.id,matchAsset(h.asset),h.from,h.to,h.place,h.fromPlace,h.note,h.condition].join(' ')));
  return result(list,list.length?table(['Thiết bị','Người giao','Người nhận','Thời điểm','Biên bản'],list.map(h=>[
    who(h.asset),sub(h.from,h.fromPlace),sub(h.to,h.place),sub(displayDate(h.at),displayTime(h.at)),link('handoffView',h.id,h.id,'file')
  ])):emptyList('Chưa có biên bản phù hợp'));
}
const types={asset:'Thiết bị',handoff:'Bàn giao',loan:'Mượn máy',renew:'Gia hạn',back:'Trả máy',job:'Công việc',record:'Bảo trì'};
function entriesFor(id=''){
  const list=[];
  const add=(asset,kind,at,key,title,detail,action,cls,img)=>{
    if((id&&asset!==id)||(filter&&filter!==kind))return;
    if(contains([matchAsset(asset),types[kind],key,title,detail].join(' ')))list.push({asset,at,key,title,detail,kind,action,cls,img});
  };
  if(!id)for(const a of assets())add(a.id,'asset',0,a.id,a.name,holder(a.id)+' · '+place(a.id)+' · '+modeInfo[mode(a.id)][0],'history','green',pict(a));
  for(const h of ops.handoffs)add(h.asset,'handoff',h.at,h.id,h.from+' → '+h.to,h.fromPlace+' → '+h.place+' · '+h.condition+' '+h.note,'handoffView','purple','handoff');
  for(const l of ops.loans){
    add(l.asset,'loan',l.at,l.id,l.borrower+' · '+l.org,l.reason+' · Hạn trả '+dateText(l.extensions[0]?.old||l.deadline),'loanView','blue','swap');
    for(const e of l.extensions)add(l.asset,'renew',e.at,l.id,l.borrower+' gia hạn',dateText(e.old)+' → '+dateText(e.date)+' · '+e.note,'loanView','amber','clock');
    if(l.backAt)add(l.asset,'back',l.backAt,l.id,l.borrower+' trả cho '+l.receiver,l.outcome+' · '+l.returnNote,'loanView','green','swap');
  }
  for(const j of ops.jobs)add(j.asset,'job',j.log.at(-1).t,j.id,j.title,jobStates[j.status][0]+' · '+(tech(j.techId)?.name||'Chưa phân công')+' · '+dateText(j.date),'jobView','amber','jobs');
  for(const p of ctx.rows)add(p.id,'record',p.at,p.ticket,p.work,[p.unit,p.extra?.tech,p.part,cost(p)].filter(Boolean).join(' · '),'ticketView','green','file');
  return list.sort((a,b)=>Number(b.kind==='asset')-Number(a.kind==='asset')||b.at-a.at);
}
function lookupPage(){
  return heading('Tra cứu','Tìm theo mã thiết bị, số sê-ri, tên người, vị trí, mã phiếu hoặc linh kiện.')+
    panel('Kết quả',tools('Nhập từ khóa…',optMap(types),'Tất cả loại'));
}
function timeline(id){
  const entries=entriesFor(id);
  return result(entries,entries.length?`<div class="timeline">${entries.map(e=>`<button data-act="${e.action}" data-val="${e.key}">
    <i class="pict ${e.cls}">${icon(e.img)}</i><div><small>${types[e.kind]} · ${e.key}${id||e.kind==='asset'?'':' · '+esc(assetText(e.asset))}</small>${sub(e.title,e.detail)}</div>
    <small>${e.at?dateTime(e.at):'Hồ sơ'}</small>${icon('right')}</button>`).join('')}</div>`:emptyList('Chưa có mục phù hợp'));
}
function lookupList(){return timeline('');}
function historyList(){return timeline(selected);}
function historyPage(){
  const a=ctx.assets.get(selected),f=profile(a.id),l=liveLoan(a.id),status=mode(a.id),w=f.warranty;
  const work=openJobs().filter(j=>j.asset===selected);
  const ownerActions=f.paused?'':only(available(a.id)?button('handoffNew','Bàn giao','handoff','secondary',a.id)+primary('loanNew','Cho mượn',a.id,'swap'):l?primary('return','Trả máy',l.id,'swap'):'',true);
  return button('back','Quay lại','back','back')+heading(a.name,a.id+' · '+(f.serial||'Chưa ghi số sê-ri'),only(button('editAsset','Chỉnh sửa','edit','secondary',a.id),true)+ownerActions)+
    card('Thông tin thiết bị',`<div class="pad">${pairs([['Người phụ trách',f.owner],['Nơi quản lý',f.location],['Người đang giữ',holder(a.id)],['Vị trí hiện tại',place(a.id)],
    ['Hết bảo hành',w?dateText(w)+(w<today()?' · Đã hết hạn':''):''],['Lần bảo trì gần nhất',displayDate(a.records.at(-1)?.at)],['Hạn bảo trì · '+a.cycle+' ngày',displayDate(a.due)],['Chi phí đã ghi',a.records.some(p=>p.extra)?money(sum(a.records,total)):'Chưa ghi']])}
    ${l?`<div class="callout">${esc(l.borrower)} đang mượn · Hạn trả ${dateText(l.deadline)}　${textBtn('loanView',l.id,l.id)}</div>`:''}
    ${work.map(j=>`<div class="callout">${textBtn('jobView',j.id+' · '+j.title,j.id)}　${jobStates[j.status][0]}</div>`).join('')}
    ${actRow(f.paused?'':only(button('jobNew','Báo hỏng','alert','secondary',a.id)+button('planAsset','Hẹn bảo trì','calendar','secondary',a.id)),!f.paused&&!l&&status!=='fix'?addTicket(a.id):'',only(link('pause',f.paused?'Mở lại thiết bị':'Tạm ngưng sử dụng',a.id),true))}</div>`,labelOf(modeInfo[status]))+
    '<div class="gap"></div>'+panel('Lịch sử thiết bị',tools('Tìm trong lịch sử…',optMap(types).slice(1),'Tất cả hoạt động'));
}
function jobPage(){
  return heading('Công việc bảo trì','Tiếp nhận báo hỏng, phân công và theo dõi tiến độ.',createJob())+
    panel('Công việc',tools('Tìm việc, thiết bị…',[['open','Chưa hoàn tất'],['late','Trễ lịch'],['high','Khẩn cấp'],...optMap(jobStates)],'Tất cả trạng thái',fSelect('personFilter','Tất cả kỹ thuật viên',optTech(),personFilter)));
}
function jobRows(list){
  if(!list.length)return emptyList('Chưa có công việc phù hợp');
  return table(['Công việc','Lịch hẹn','Phụ trách','Trạng thái','Thao tác'],list.map(j=>[
    `<button class="who" data-act="jobView" data-val="${j.id}"><span>${sub(j.title,j.id+' · '+j.asset+' · '+kinds[j.kind])}</span></button>`,
    `<span class="${isLate(j)?'ink-red':''}">${dateText(j.date)}</span><small class="${j.priority==='high'?'ink-red':''}">${priority[j.priority]}</small>`,
    esc(tech(j.techId)?.name||'Chưa giao'),labelOf(jobStates[j.status]),link('jobView','Chi tiết',j.id,'right')]));
}
function jobTable(){
  const list=ops.jobs.filter(j=>(!filter||filter===j.status||filter==='open'&&pending(j)||filter==='late'&&isLate(j)||filter==='high'&&j.priority==='high'&&pending(j))&&(!personFilter||j.techId===personFilter)&&contains([j.title,j.note,j.id,matchAsset(j.asset),tech(j.techId)?.name,j.ticket].join(' '))).sort(jobSort);
  return result(list,jobRows(list));
}
function recordPage(){
  return heading('Phiếu bảo trì','Tra cứu công việc đã hoàn thành, chi phí và linh kiện đã sử dụng.',addTicket())+
    panel('Phiếu đã ghi',tools('Tìm phiếu, linh kiện…',optAssets(),'Tất cả thiết bị'));
}
function recordTable(){
  const list=ctx.rows.slice().reverse().filter(p=>(!filter||filter===p.id)&&contains([p.ticket,matchAsset(p.id),p.unit,p.part,p.work,p.extra?.tech,p.extra?.job].join(' '))).sort((a,b)=>b.at-a.at);
  return result(list,table(['Phiếu / Công việc','Thiết bị','Thực hiện','Chi phí','Thao tác'],list.map(p=>[
    `<button class="who" data-act="ticketView" data-val="${p.ticket}"><span>${sub(p.work,p.ticket+' · '+displayDate(p.at))}</span></button>`,who(p.id),sub(p.extra?.tech||p.unit,p.extra?p.unit:''),cost(p),
    actRow(link('verify','Đối chiếu',p.ticket,'check'),link('ticketView','Chi tiết',p.ticket))])));
}
function stockPage(){
  return heading('Kho linh kiện',lowStock().length+' mặt hàng đã chạm hoặc xuống dưới ngưỡng tồn tối thiểu.',only(primary('partNew','Thêm linh kiện'),true))+
    panel('Linh kiện',tools('Tìm mã, tên linh kiện…',[['low','Tồn thấp'],['enough','Đủ hàng']]));
}
function stockTable(){
  const list=ops.parts.filter(s=>contains(s.id+' '+s.name)&&(!filter||(filter==='low')===(s.qty<=s.min)));
  return result(list,table(['Tên linh kiện','Tồn kho','Tối thiểu','Đơn giá','Thao tác'],list.map(s=>[
    sub(s.name,s.id),tag(s.qty+' '+s.unit,s.qty<=s.min?'amber':'green'),number(s.min),money(s.price),
    actRow(link('stockView','Lịch sử',s.id),only(button('receive','Nhập kho','plus','secondary compact',s.id),true))])));
}
function teamPage(){
  return heading('Kỹ thuật viên','Phân công theo chuyên môn và số công việc đang phụ trách.',only(primary('techEdit','Thêm kỹ thuật viên'),true))+
    panel('Nhân sự',tools('Tìm tên, tổ, chuyên môn…',[['free','Chưa có việc'],['busy','Đang có việc'],['off','Tạm nghỉ']]));
}
function teamTable(){
  const jobs=p=>openJobs().filter(j=>j.techId===p.id);
  const list=ops.people.filter(p=>contains([p.id,p.name,p.skill,p.unit,p.phone].join(' '))&&(!filter||filter===(!p.active?'off':jobs(p).length?'busy':'free')));
  return result(list,table(['Kỹ thuật viên','Chuyên môn','Liên hệ','Phân công','Thao tác'],list.map(p=>[
    sub(p.name,p.id+' · '+p.unit),esc(p.skill),esc(p.phone||'—'),p.active?textBtn('assigned',jobs(p).length+' việc đang mở',p.id):tag('Tạm nghỉ'),
    actRow(link('assigned','Xem việc',p.id),only(link('techEdit','Sửa',p.id,'edit'),true))])));
}


// Báo cáo theo thiết bị và chứng từ in được
function reportPage(){
  return heading('Báo cáo chi phí','Tổng hợp từ các phiếu bảo trì đã hoàn tất.',
    button('csv','Xuất CSV','down')+primary('print','In báo cáo','','printer'))+
    `<section class="card"><div class="head report-filter"><label>Từ ngày<input id="from" type="date" value="${report.from}"></label>
    <label>Đến ngày<input id="to" type="date" value="${report.to}"></label><label>Thiết bị${fSelect('reportAsset','Tất cả thiết bị',optAssets(),report.asset)}</label>${button('clear','Xóa bộ lọc','redo')}</div></section><div class="gap"></div><div id="list"></div>`;
}
function aggregates(){
  ensure(!report.from||!report.to||report.from<=report.to,'Ngày kết thúc phải từ ngày bắt đầu trở đi.');
  const rows=ctx.rows.filter(p=>(!report.asset||p.id===report.asset)&&(!report.from||iso(p.at)>=report.from)&&(!report.to||iso(p.at)<=report.to));
  const groups=assets().map(a=>{
    const subset=rows.filter(p=>p.id===a.id);
    return {a,n:subset.length,missing:subset.filter(p=>!p.extra).length,parts:sum(subset,materials),labor:sum(subset,p=>p.extra?.labor||0),cost:sum(subset,total)};
  }).filter(x=>x.n).sort((a,b)=>b.cost-a.cost);
  return {rows,groups};
}
function reportBody(){
  if(report.from&&report.to&&report.from>report.to)return '<p class="callout red">Ngày kết thúc phải từ ngày bắt đầu trở đi.</p>';
  const {rows,groups}=aggregates();
  const missing=rows.filter(p=>!p.extra).length;
  const metrics=[['Phiếu hoàn tất',rows.length],['Tiền công',money(sum(groups,x=>x.labor))],['Tiền linh kiện',money(sum(rows,materials))],['Tổng đã ghi',money(sum(rows,total))]];
  const top=Math.max(1,...groups.map(x=>x.cost));
  const period=!report.from&&!report.to?'Tất cả các ngày':[report.from?'Từ '+dateText(report.from):'',report.to?'Đến '+dateText(report.to):''].filter(Boolean).join(' · ');
  const scope=report.asset?assetText(report.asset):'Tất cả thiết bị';
  return '<p class="print-scope">'+esc(period+' · '+scope+' · Ngày in '+dateText(today()))+'</p>'+`<div class="stats">${metrics.map(([k,v])=>`<div class="card stat cost"><span>${k}</span><b>${v}</b></div>`).join('')}</div>`+
    (missing?`<p class="callout amber">Có ${missing} phiếu chưa ghi chi phí. Tổng tiền chỉ tính trên các phiếu có chi phí.</p><div class="gap"></div>`:'')+
    card('Chi phí theo thiết bị',groups.length?table(['Thiết bị','Số phiếu','Tiền công','Linh kiện','Tổng đã ghi'],groups.map(x=>[
      who(x.a.id),String(x.n),x.n===x.missing?'—':money(x.labor),x.n===x.missing?'—':money(x.parts),x.n===x.missing?'Chưa ghi':`<b>${money(x.cost)}</b><div class="bar"><i style="width:${x.cost/top*100}%"></i></div>`])):emptyList('Chưa có phiếu trong kỳ'))+
    '<div class="gap"></div>'+card('Chi tiết theo phiếu',rows.length?table(['Mã phiếu','Ngày','Thiết bị','Công việc','Chi phí'],rows.sort((a,b)=>b.at-a.at).map(p=>[link('ticketView',p.ticket,p.ticket),displayDate(p.at),p.id,esc(p.work),cost(p)])):emptyList('Chưa có dữ liệu'));
}
function exportReport(){
  const {groups}=aggregates();
  ensure(groups.length,'Chưa có số liệu trong khoảng đã chọn.');
  const quote=v=>{let s=String(v);if(/^\s*[=+\-@]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
  const rows=[['Mã thiết bị','Thiết bị','Số phiếu','Chưa ghi chi phí','Tiền công (đ)','Linh kiện (đ)','Tổng đã ghi (đ)','Từ ngày','Đến ngày'],
    ...groups.map(g=>[g.a.id,g.a.name,g.n,g.missing,...(g.n===g.missing?['','','']:[g.labor,g.parts,g.cost]),report.from,report.to])];
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(row=>row.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  a.download='Chi-phi-bao-tri-'+today()+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
function paper(title,id,asset,details,actions='',sign=['Người giao','Người nhận']){
  dialog(title+' · '+id,`<div class="body"><div>${who(asset)}</div>${details}
    <div class="signature">${sign.map(s=>`<b>${s}</b>`).join('')}</div><footer>${button('print','In phiếu','printer')}${actions}</footer></div>`);
  $('#modal').className='paper';
}
function showLoan(id){
  const l=ops.loans.find(x=>x.id===id);
  paper('Phiếu mượn trả',id,l.asset,labelOf(loanStates[loanKey(l)])+
    pairs([['Người mượn',l.borrower],['Đơn vị',l.org],['Liên hệ',l.contact],['Người phụ trách',l.owner],['Lúc mượn',dateTime(l.at)],['Hạn trả',dateText(l.deadline)],['Mục đích',l.reason],['Tình trạng khi giao',l.condition]])+
    l.extensions.map(e=>`<div class="callout">Gia hạn từ ${dateText(e.old)} đến ${dateText(e.date)} · ${esc(e.note)} · ${dateTime(e.at)}</div>`).join('')+
    (l.backAt?'<hr>'+pairs([['Người nhận lại',l.receiver],['Ngày trả',dateTime(l.backAt)],['Tình trạng khi trả',l.outcome],['Ghi chú',l.returnNote]])+(l.job?textBtn('jobView','Xem công việc '+l.job,l.job):''):''),
    !l.backAt?only(button('renew','Gia hạn','calendar','secondary',id)+primary('return','Trả máy',id,'swap'),true):'',['Người mượn','Người phụ trách']);
}
function showHandoff(id){
  const h=ops.handoffs.find(x=>x.id===id);
  paper('Biên bản bàn giao',id,h.asset,pairs([['Người giao',h.from],['Người nhận',h.to],['Vị trí cũ',h.fromPlace],['Vị trí mới',h.place],['Thời điểm',dateTime(h.at)],['Tình trạng',h.condition],['Ghi chú',h.note]]));
}
function showTicket(id){
  const p=ticket(id),e=p.extra;
  const lines=e?.lines.map(l=>`<div class="between"><span>${esc(l.name)} · ${l.qty} × ${money(l.price)}</span><b>${money(l.price*l.qty)}</b></div>`).join('')||'';
  paper('Phiếu bảo trì',id,p.id,pairs([['Thời điểm thực hiện',dateTime(p.at)],['Thời điểm ghi',dateTime(p.block.time)],['Đơn vị sửa chữa',p.unit],['Kỹ thuật viên',e?.tech],['Công việc',p.work],['Linh kiện',p.part],['Loại công việc',kinds[e?.kind]],['Mã công việc',e?.job]])+
    (e?'<hr>'+lines+pairs([['Tiền công',money(e.labor)],['Linh kiện',money(materials(p))],['Tổng cộng',cost(p)]]):'<small>Phiếu cũ chưa ghi chi phí.</small>')+
    (p.proof?'<hr><div class="callout green">Phiếu đã có biên nhận Hardhat khi ghi. Dùng Đối chiếu để kiểm tra lại mạng hiện tại; dữ liệu chi tiết vẫn lưu trên trình duyệt.</div>'+pairs([['Hợp đồng',p.proof.contract],['Người xác nhận',p.proof.author],['Mã giao dịch',p.proof.txHash],['Mã băm phiếu',p.proof.digest]]):'<div class="callout">Phiếu mẫu hoặc phiếu cũ: chỉ có trong sổ cục bộ, chưa được ghi lên Hardhat qua MetaMask.</div>'),
    primary('verify','Đối chiếu',id,'check'),['Kỹ thuật viên','Đại diện đơn vị']);
  attachTicket(p);

}
function showJob(id){
  const j=job(id),l=liveLoan(j.asset);
  const editable=pending(j);
  let actions=editable?only(button('jobCancel','Hủy việc','','secondary',id)+button('jobEdit',j.techId?'Đổi lịch / người làm':'Phân công','edit','secondary',id),true):'';
  if(!l&&j.status==='ready')actions+=only(primary('start','Bắt đầu',id,'tick'));
  if(!l&&j.status==='doing')actions+=only(primary('complete','Hoàn tất',id,'check'));
  if(j.ticket)actions+=primary('ticketView','Xem '+j.ticket,j.ticket,'file');
  dialog('Công việc '+id,`<div class="body"><div class="between">${labelOf(jobStates[j.status])}${tag(priority[j.priority],j.priority==='high'?'red':'gray')}</div>
  <h2>${esc(j.title)}</h2>${who(j.asset)}
  ${pairs([['Loại',kinds[j.kind]],['Lịch hẹn',dateText(j.date)],['Kỹ thuật viên',tech(j.techId)?.name||'Chưa giao'],['Ghi chú',j.note]])}
  ${l&&editable?`<div class="callout">Máy còn đang cho mượn. Cần nhận lại trước khi làm. ${textBtn('loanView',l.id,l.id)}</div>`:''}
  <hr><div class="log">${j.log.map(x=>`<p><small>${dateTime(x.t)}</small>${esc(x.text)}</p>`).join('')}</div><footer>${actions||button('close','Đóng')}</footer></div>`);
}
function showStock(id){
  const s=part(id);
  const moves=ops.moves.filter(m=>m.id===id).map(m=>({t:m.at,qty:'+'+m.qty,label:m.source+' · '+money(m.price)+'/'+s.unit}));
  for(const p of ctx.rows){
    const l=p.extra?.lines.find(l=>l.id===id);
    if(l)moves.push({t:p.at,qty:'−'+l.qty,label:p.id+' · '+p.ticket+' · '+money(l.price)+'/'+l.unit});
  }
  dialog(s.name,`<div class="body">${pairs([['Tồn kho',s.qty+' '+s.unit],['Mức tối thiểu',s.min+' '+s.unit],['Đơn giá hiện tại',money(s.price)],['Mã linh kiện',id]])}<hr><h3>Nhập và sử dụng</h3>
    <div class="log">${moves.sort((a,b)=>b.t-a.t).map(m=>`<p><small>${dateTime(m.t)}</small><b>${m.qty}</b> · ${esc(m.label)}</p>`).join('')||'Chưa có giao dịch.'}</div>
    <footer>${only(button('partEdit','Sửa thông tin','edit','secondary',id)+primary('receive','Nhập kho',id),true)||button('close','Đóng')}</footer></div>`);
}



// Biểu mẫu nghiệp vụ
const field=(key,label,v='',attrs='',wide=false)=>input(key,label,v,attrs||'maxlength="100"',wide);
const opt=(...args)=>field(...args).replace('input required','input');
const choose=(k,label,items,val='',wide=false,required=true)=>`<label class="${wide?'wide':''}">${label}<select name="${k}" ${required?'required':''}>${options(items,val)}</select></label>`;
const amount=(k,label,v=0,max=999999999,min=0)=>field(k,label,v,`type="number" min="${min}" max="${max}" step="1"`);
const dateInput=(k,label,v,attr='')=>field(k,label,v,`type="date" ${attr}`);
const note=(k,label,v='',req=false,limit=250)=>`<label class="wide">${label}<textarea name="${k}" rows="2" ${req?'required':''} maxlength="${limit}">${esc(v)}</textarea></label>`;
function pickAsset(list,id=''){
  const opts=optAssets(list);
  if(id)return field('asset','Thiết bị',id,'readonly',true)+`<small class="wide">${esc(ctx.assets.get(id).name)}</small>`;
  return choose('asset','Thiết bị',[['','Chọn thiết bị'],...opts],'',true);
}
function formBox(name,title,content,label,id='',below='',danger=false){
  dialog(title,`<form id="${name}" data-key="${esc(id)}" class="body"><div class="fields">${content}</div>${below}${footer(label,danger?'close':'tick',danger)}</form>`);
}
function assetForm(id=''){
  requireWrite(true);
  const a=ctx.assets.get(id),f=profile(id);
  formBox('asset-form',id?'Chỉnh sửa thiết bị':'Thêm thiết bị',
    field('id','Mã thiết bị',id,id?'readonly':'maxlength="32" placeholder="VD: TB-09"')+
    field('cycle','Chu kỳ bảo trì (ngày)',a?.cycle||30,'type="number" min="1" max="3650" '+(id?'readonly':''))+
    field('name','Tên thiết bị',a?.name,'maxlength="60" '+(id?'readonly':''),true)+
    opt('serial','Số sê-ri',f.serial)+opt('warranty','Hết bảo hành',f.warranty,'type="date"')+
    opt('location','Vị trí quản lý',f.location,id&&f.location?'readonly':'maxlength="100"')+
    opt('owner','Người phụ trách',f.owner,id&&f.owner?'readonly':'maxlength="100"'),
    id?'Lưu thay đổi':'Đăng ký',id,id?'<small>Thay đổi người phụ trách hoặc vị trí qua biên bản bàn giao. Mã, tên và chu kỳ đã đăng ký được giữ nguyên.</small>':'');
}
function moveForm(isLoan,id=''){
  requireWrite(true);
  const list=active().filter(a=>available(a.id));
  if(!list.length)return dialog('Chưa có máy sẵn sàng',`<div class="body"><p>Thiết bị đang mượn, chờ sửa, đang bảo trì hoặc tạm ngưng chưa thể giao.</p>${button('go','Xem danh sách thiết bị','','primary','assets')}</div>`);
  const head=pickAsset(list,id)+'<div class="wide callout" id="custody"></div>';
  formBox(isLoan?'loan-form':'handoff-form',isLoan?'Cho mượn thiết bị':'Bàn giao thiết bị',head+
    (isLoan?field('borrower','Người mượn')+field('org','Đơn vị / Nơi sử dụng')+opt('contact','Điện thoại hoặc email')+
      dateInput('deadline','Hạn trả',shift(today(),7),'min="'+today()+'"')+field('reason','Mục đích sử dụng','','maxlength="150"',true):
      '<label id="from-owner" class="wide" hidden>Người giao<input name="from" disabled maxlength="100" placeholder="Điền nếu chưa có người phụ trách"></label>'+field('to','Người nhận')+field('place','Vị trí mới'))+
    field('condition','Tình trạng và phụ kiện','Hoạt động tốt','maxlength="160"',true)+
    (isLoan?'':note('note','Ghi chú')),isLoan?'Xác nhận cho mượn':'Xác nhận bàn giao',id);
  custodyHint();
}
function custodyHint(){
  const id=$('#modal [name=asset]')?.value;
  if($('#custody'))$('#custody').textContent=id?'Đang quản lý · '+holder(id)+' · '+place(id):'Chỉ hiển thị các thiết bị sẵn sàng.';
  if($('#from-owner')){const show=!!id&&!profile(id).owner;$('#from-owner').hidden=!show;$('#from-owner input').disabled=!show;}
}
function returnForm(id){
  requireWrite(true);const l=ops.loans.find(x=>x.id===id);
  formBox('return-form','Nhận lại thiết bị',`<div class="wide callout">${esc(assetText(l.asset))}<br>${esc(l.borrower)} · Hạn trả ${dateText(l.deadline)}</div>`+
    field('receiver','Người nhận lại',profile(l.asset).owner||'')+choose('outcome','Tình trạng khi trả',[['ok','Hoạt động tốt'],['broken','Hỏng, cần sửa']])+
    note('returnNote','Ghi chú / Mô tả hư hỏng')+'<small class="wide" id="damaged" hidden>Máy hỏng sẽ được chuyển sang chờ sửa và tự tạo công việc khẩn cấp.</small>','Xác nhận trả máy',id);
}
function renewForm(id){
  requireWrite(true);const l=ops.loans.find(x=>x.id===id);
  const min=shift(l.deadline<today()?today():l.deadline,1);
  formBox('renew-form','Gia hạn '+id,field('old','Hạn cũ',dateText(l.deadline),'readonly')+dateInput('date','Hạn mới',min,'min="'+min+'"')+note('note','Lý do gia hạn','',true),'Lưu hạn mới',id);
}
function jobForm(asset='',d='',id=''){
  requireWrite(!!id);
  const j=job(id)||{}, techs=ops.people.filter(p=>p.active);
  const scheduled=d||j.date||today();
  formBox('job-form',id?'Cập nhật công việc':asset&&!d?'Báo hỏng thiết bị':d?'Hẹn bảo trì':'Tạo công việc',
    pickAsset(active(),j.asset||asset)+field('title','Nội dung công việc',j.title,'maxlength="150" placeholder="VD: Máy chiếu không nhận tín hiệu"',true)+
    choose('kind','Loại công việc',optMap(kinds),j.kind||(d?'routine':'repair'))+
    choose('priority','Ưu tiên',optMap(priority),j.priority||(asset&&!d?'high':'normal'))+
    dateInput('date','Ngày hẹn',scheduled)+
    (admin()?choose('techId','Phân công',[['','Chờ phân công'],...optTech(techs)],j.techId,false,false):'<small>Quản trị viên sẽ phân công người xử lý.</small>')+
    note('note','Ghi chú',j.note),id?'Cập nhật':'Tạo công việc',id);
}
function techForm(id){
  requireWrite(true);
  const p=tech(id)||{};
  formBox('tech-form',id?'Cập nhật kỹ thuật viên':'Thêm kỹ thuật viên',
    field('name','Họ và tên',p.name)+field('unit','Đơn vị / Tổ',p.unit)+field('skill','Chuyên môn',p.skill)+
    opt('phone','Số điện thoại',p.phone,'type="tel" maxlength="30"')+
    choose('active','Trạng thái',[['yes','Nhận việc'],['no','Tạm nghỉ']],p.active===false?'no':'yes',true),'Lưu thông tin',id);
}
function partForm(id=''){
  requireWrite(true);const s=part(id)||{};
  formBox('part-form',id?'Sửa thông tin linh kiện':'Thêm linh kiện',
    field('id','Mã linh kiện',id||sequence('LK-',ops.parts.map(s=>s.id)),id?'readonly':'maxlength="32"')+field('unit','Đơn vị tính',s.unit||'Cái',id?'readonly':'maxlength="24"')+
    field('name','Tên linh kiện',s.name,'maxlength="64"',true)+
    (id?'':amount('qty','Tồn ban đầu',0,999999))+amount('min','Tồn tối thiểu',s.min||0,999999)+amount('price','Đơn giá (đ)',s.price||0),'Lưu linh kiện',id);
}
function receiveForm(id){
  requireWrite(true);const s=part(id);
  formBox('receive-form','Nhập kho · '+s.name,amount('qty','Số lượng ('+esc(s.unit)+')',1,999999,1)+amount('price','Đơn giá mới (đ)',s.price)+field('source','Nhà cung cấp / Nguồn hàng','','maxlength="100"',true),'Nhập kho',id);
}
const clockValue=t=>new Date((t+7*3600)*1000).toISOString().slice(11,19);
const performed=x=>Date.parse(dateOK(x.date)+'T'+x.time+'+07:00')/1000;
function stockLine(){
  return `<div class="supply">${choose('sku','Linh kiện trong kho',[['','Chọn linh kiện'],...ops.parts.map(s=>[s.id,s.name+' · còn '+s.qty+' · '+money(s.price)])])}${amount('qty','SL',1,9999,1)}${ico('removeLine','Bỏ dòng','trash')}</div>`;
}
function updateCost(){
  if(!$('#ticket-cost'))return;
  let total=Number($('#ticket-form [name=labor]').value)||0;
  for(const el of document.querySelectorAll('.supply'))total+=(part(el.querySelector('select').value)?.price||0)*Number(el.querySelector('input').value);
  $('#ticket-cost').textContent=money(total);
}
function ticketForm(id='',jobId='',verify=''){
  const orig=ticket(verify),j=job(jobId),stamp=orig?.at||now();
  if(!orig)requireWrite();
  const list=active().filter(a=>!liveLoan(a.id)&&(mode(a.id)!=='fix'||j?.asset===a.id));
  if(!orig&&!list.length)return dialog('Chưa thể ghi phiếu','<div class="body">Cần nhận lại máy đang mượn hoặc hoàn tất việc đang xử lý từ danh sách công việc.'+button('go','Xem công việc','','primary','jobs')+'</div>');
  const person=tech(j?.techId)||ops.people.find(p=>p.active);
  if(!orig&&!person)return dialog('Chưa có người nhận việc','<div class="body">Cần có ít nhất một kỹ thuật viên đang nhận việc.'+button('go','Xem kỹ thuật viên','','primary','team')+'</div>');
  const ticketNo=orig?.ticket||sequence('BT-',ctx.rows.map(r=>r.ticket));
  const technician=orig?'':(j?field('technician','Kỹ thuật viên',person.name,'readonly'):choose('techId','Kỹ thuật viên',optTech(ops.people.filter(p=>p.active)),person.id));
  const lines=orig?'':`<div class="supply-list wide"></div><div class="between wide">${textBtn('addLine','+ Dùng linh kiện trong kho')}<strong id="ticket-cost">0 ₫</strong></div>`;
  formBox('ticket-form',orig?'Đối chiếu phiếu '+verify:j?'Hoàn tất '+j.id:'Ghi phiếu bảo trì',
    (orig?`<div class="callout wide">${esc(assetText(orig.id))} · Kiểm tra bản sao, phiếu gốc được giữ nguyên.</div>`:'<div class="callout wide">Khi ghi phiếu, hãy xác nhận giao dịch trên MetaMask ở mạng Hardhat Localhost. Phiếu và kho được cập nhật sau khi giao dịch thành công.</div>'+pickAsset(list,j?.asset||id))+
    field('ticket','Mã phiếu',ticketNo,'maxlength="32"')+
    (orig?'':choose('kind','Loại công việc',j?[[j.kind,kinds[j.kind]]]:optMap(kinds),j?.kind||'routine'))+
    dateInput('date','Ngày thực hiện',iso(stamp),'max="'+today()+'"')+
    field('time','Giờ thực hiện',clockValue(stamp),'type="time" step="1"')+
    technician+field('unit','Đơn vị sửa chữa',orig?.unit||person?.unit,'maxlength="160"')+
    (orig?(orig.extra?amount('labor','Tiền công (đ)',orig.extra.labor):''):amount('labor','Tiền công (đ)'))+
    note('work','Công việc đã thực hiện',orig?.work||j?.title,true,160)+
    (orig?field('part','Linh kiện',orig.part,'maxlength="600"',true):opt('part','Linh kiện khác / Ghi chú','','maxlength="140" placeholder="Không thay nếu để trống"',true))+lines,
    orig?'Kiểm tra':j?'Hoàn tất và ghi phiếu':'Ghi phiếu',jobId,'<div id="result" aria-live="polite"></div>');
  $('#ticket-form').dataset.verify=verify;
  $('#modal').className='large';
}


// Quy tắc chuyển trạng thái. Không xóa biên bản đã hoàn tất.
function appendJob(asset,title,kind,priority,date,techId,note){
  const id=sequence('CV-',ops.jobs.map(x=>x.id));
  const log=[{t:now(),text:'Tạo công việc · '+(tech(techId)?.name||'Chờ phân công')+' · '+dateText(date)}];
  ops.jobs.push({id,asset,title,kind,priority,date,techId,note,status:techId?'ready':'waiting',log});
  return id;
}
function checkWork(asset,techId='',except=''){
  ensure(!profile(asset).paused&&!liveLoan(asset),'Hãy nhận lại hoặc mở lại thiết bị trước khi thực hiện.');
  ensure(!ops.jobs.some(j=>j.asset===asset&&j.id!==except&&j.status==='doing'),'Máy đang được xử lý. Hãy hoàn tất trong mục Công việc.');
  if(techId)ensure(tech(techId)?.active,'Kỹ thuật viên đang tạm nghỉ.');
}
async function saveTicket(f,x){
  const original=ticket(f.dataset.verify),j=job(f.dataset.key);
  if(original){
    const p=normalize({...x,id:original.id,at:performed(x),extra:original.extra?{...original.extra,labor:integer(x.labor)}:null});
    const [ok]=await ctx.ledger.read('verify',ChainTools.id(original.id),original.index,digest(p));
    const t=$('#result');t.className='callout '+(ok?'green':'red');
    if(!ok)t.textContent='Nội dung không khớp với phiếu gốc.';
    else if(!original.proof)t.textContent='Nội dung khớp với sổ cục bộ. Phiếu cũ chưa có bằng chứng Hardhat.';
    else {
      try{
        ensure(window.BAOTRI_CHAIN&&ChainTools.getAddress(window.BAOTRI_CHAIN.address)===ChainTools.getAddress(original.proof.contract),'Hợp đồng hiện tại không khớp với biên nhận của phiếu.');
        const chain=chainForPending();await chain.verifyNetwork();
        const proof=await chain.proof(ChainTools.id(original.ticket));
        const matches=proof.asset.toLowerCase()===ChainTools.id(original.id).toLowerCase()&&proof.digest.toLowerCase()===digest(p).toLowerCase()&&ChainTools.getAddress(proof.author)===ChainTools.getAddress(original.proof.author);
        t.className='callout '+(matches?'green':'red');
        t.textContent=matches?'Nội dung khớp với sổ cục bộ và bằng chứng trên Hardhat.':'Không tìm thấy bằng chứng khớp trên mạng Hardhat hiện tại.';
      }catch(e){t.className='callout';t.textContent='Nội dung khớp sổ cục bộ; chưa kiểm tra được Hardhat: '+e.message;}
    }
    t.scrollIntoView({block:'nearest'});return;
  }
  const id=code(x.asset),t=code(x.ticket);
  await change(async()=>{
    const employee=tech(j?.techId||x.techId);
    ensure(employee?.active,'Chọn kỹ thuật viên đang nhận việc.');
    checkWork(id,employee.id,j?.id);
    ensure(!j||j.status==='doing'&&j.asset===id,'Công việc chưa được bắt đầu hoặc đã đóng.');
    const at=performed(x);
    ensure(!ticket(t),errors.DUP_TICKET);
    ensure(at>(ctx.assets.get(id)?.records.at(-1)?.at||0)&&at<=now(),errors.BAD_TIME);
    if(j)ensure(at>=j.log[0].t,'Ngày hoàn tất không được trước thời điểm tạo việc.');
    const lines=[];
    for(const row of f.querySelectorAll('.supply')){
      const s=part(row.querySelector('select').value),qty=integer(row.querySelector('input').value,9999,1);
      ensure(s,'Hãy chọn linh kiện trong kho.');
      ensure(!lines.some(l=>l.id===s.id),'Linh kiện đã chọn. Hãy gộp số lượng vào một dòng.');
      ensure(s.qty>=qty,s.name+' chỉ còn '+s.qty+' '+s.unit+'.');
      lines.push({id:s.id,name:s.name,unit:s.unit,qty,price:s.price});
    }
    const payload={techId:employee.id,tech:employee.name,kind:j?.kind||x.kind,job:j?.id||'',labor:integer(x.labor),lines};
    const partText=[...lines.map(l=>l.name+' × '+l.qty),x.part.trim()].filter(Boolean).join(', ')||'Không thay';
    const event={type:'record',id,ticket:t,at,unit:x.unit,work:x.work,part:partText,extra:payload};
    const pending=await preparePending(event,j?.id||'');
    const proof=await submitPending(pending);
    await commit({...event,proof});
    for(const line of lines)part(line.id).qty-=line.qty;
    if(j){j.status='done';j.ticket=t;j.log.push({t:now(),text:'Hoàn tất · '+t});}
  });
  localStorage.removeItem(PENDING_KEY);
  finish('Đã ghi phiếu '+t+'.',page==='history'?'':'records');
  showTicket(t);
}
async function onSubmit(f){
  const x=Object.fromEntries(new FormData(f)),id=f.dataset.key,kind=f.getAttribute('id');
  if($('#error'))$('#error').textContent='';
  if(kind==='ticket-form')return saveTicket(f,x);
  let msg='Đã lưu thay đổi.',after=null,go='',focus='';
  const techAction=['job-form','start-form'].includes(kind)&&!(kind==='job-form'&&id);
  await change(async()=>{
    switch(kind){
      case 'asset-form':{
        const asset=code(x.id),serial=x.serial.trim();
        ensure(!serial||!ops.profiles.some(o=>o.id!==asset&&o.serial?.toUpperCase()===serial.toUpperCase()),'Số sê-ri đang thuộc thiết bị khác.');
        if(!id){
          ensure(!ctx.assets.has(asset),errors.DUP_ASSET);
          await commit({type:'asset',id:asset,name:x.name,cycle:integer(x.cycle,3650,1)});
        }
        const old=profile(asset);
        const updated={...old,id:asset,serial,warranty:x.warranty?dateOK(x.warranty):'',owner:old.owner||x.owner.trim(),location:old.location||x.location.trim()};
        ops.profiles=ops.profiles.filter(o=>o.id!==asset).concat(updated);
        msg=id?'Đã cập nhật hồ sơ.':'Đã đăng ký '+asset+'.';if(!id){go='history';focus=asset;}break;
      }
      case 'pause-form':{
        ensure(!liveLoan(id)&&!openJobs().some(j=>j.asset===id),'Cần nhận lại thiết bị và xử lý hết công việc trước khi tạm ngưng.');
        const old=profile(id);
        ops.profiles=ops.profiles.filter(o=>o.id!==id).concat({...old,id,paused:!old.paused});
        msg=old.paused?'Đã mở lại thiết bị.':'Đã tạm ngưng thiết bị.';break;
      }
      case 'handoff-form':case 'loan-form':{
        const asset=code(x.asset),old=profile(asset);
        ensure(ctx.assets.has(asset)&&available(asset),'Thiết bị chưa sẵn sàng để giao.');
        const condition=clean(x.condition),at=now();
        if(kind==='handoff-form'){
          const to=clean(x.to),place=clean(x.place);
          ensure(old.owner!==to||old.location!==place,'Người nhận và vị trí chưa thay đổi.');
          const key=sequence('BG-',ops.handoffs.map(h=>h.id));
          ops.handoffs.push({id:key,asset,from:old.owner||x.from?.trim()||'Chưa phân công',fromPlace:old.location||'Chưa ghi vị trí',to,place,at,condition,note:x.note.trim()});
          ops.profiles=ops.profiles.filter(o=>o.id!==asset).concat({...old,id:asset,owner:to,location:place});
          msg='Đã bàn giao '+asset+'.';after=()=>showHandoff(key);go='handoffs';
        }else{
          ensure(dateOK(x.deadline)>=today(),'Hạn trả không được trước hôm nay.');
          const key=sequence('MT-',ops.loans.map(l=>l.id));
          ops.loans.push({id:key,asset,borrower:clean(x.borrower),org:clean(x.org),contact:x.contact.trim(),reason:clean(x.reason),condition,at,deadline:x.deadline,owner:old.owner||'',place:old.location||'',extensions:[]});
          msg='Đã cho mượn '+asset+'.';after=()=>showLoan(key);go='loans';
        }
        break;
      }
      case 'return-form':case 'renew-form':{
        const l=ops.loans.find(y=>y.id===id);
        ensure(l&&!l.backAt,'Phiếu mượn này đã đóng.');
        if(kind==='renew-form'){
          ensure(dateOK(x.date)>l.deadline&&x.date>today(),'Chọn ngày sau hạn cũ và sau hôm nay.');
          l.extensions.push({at:now(),old:l.deadline,date:x.date,note:clean(x.note,250)});
          l.deadline=x.date;msg='Đã gia hạn đến '+dateText(x.date)+'.';
        }else{
          const broken=x.outcome==='broken';
          ensure(!broken||x.returnNote.trim(),'Hãy mô tả hư hỏng để tạo công việc sửa chữa.');
          l.backAt=now();l.receiver=clean(x.receiver);l.outcome=broken?'Hỏng, cần sửa':'Hoạt động tốt';l.returnNote=x.returnNote.trim();
          if(broken)l.job=appendJob(l.asset,'Sửa '+l.asset+' sau khi trả máy','repair','high',today(),'',l.returnNote+' · '+l.id);
          msg='Đã nhận lại '+l.asset+(broken?' và tạo '+l.job:'')+'.';
        }
        after=()=>showLoan(id);break;
      }
      case 'job-form':{
        const asset=code(x.asset),title=clean(x.title),date=dateOK(x.date),techId=admin()?x.techId:'',note=x.note.trim();
        ensure(ctx.assets.has(asset)&&!profile(asset).paused,'Thiết bị tạm ngưng hoặc không tồn tại.');
        ensure(!techId||tech(techId)?.active,'Kỹ thuật viên đang tạm nghỉ.');
        if(id){
          const j=job(id);
          ensure(pending(j)&&j.asset===asset,'Công việc này đã đóng.');
          ensure(j.status!=='doing'||techId,'Không bỏ trống người xử lý khi đã bắt đầu.');
          Object.assign(j,{title,date,techId,note,kind:x.kind,priority:x.priority,status:j.status==='doing'?'doing':techId?'ready':'waiting'});
          j.log.push({t:now(),text:'Cập nhật · '+(tech(techId)?.name||'Chờ phân công')+' · '+dateText(date)});
        }
        const key=id||appendJob(asset,title,x.kind,x.priority,date,techId,note);
        after=()=>showJob(key);msg='Đã lưu '+key+'.';if(!id&&page!=='calendar')go='jobs';break;
      }
      case 'cancel-form':{
        const j=job(id);ensure(pending(j),'Công việc đã đóng.');
        j.status='cancel';j.log.push({t:now(),text:'Hủy · '+clean(x.reason,250)});msg='Đã hủy '+id+'.';break;
      }
      case 'tech-form':{
        const key=id||sequence('KT-',ops.people.map(p=>p.id)),active=x.active==='yes';
        ensure(active||!openJobs().some(j=>j.techId===key),'Hãy phân công lại các việc còn mở trước khi cho tạm nghỉ.');
        const person={id:key,name:clean(x.name),unit:clean(x.unit),skill:clean(x.skill),phone:x.phone.trim(),active};
        if(id)Object.assign(tech(id),person);else ops.people.push(person);
        if(!id)go='team';break;
      }
      case 'part-form':{
        const key=code(x.id),name=clean(x.name,64),unit=clean(x.unit,24),price=integer(x.price),min=integer(x.min,999999);
        if(id)Object.assign(part(id),{name,min,price});
        else{
          ensure(!part(key),'Mã linh kiện đã tồn tại.');
          const qty=integer(x.qty,999999);
          ops.parts.push({id:key,name,unit,price,min,qty});
          if(qty)ops.moves.push({id:key,at:now(),source:'Tồn ban đầu',qty,price});go='stock';
        }break;
      }
      case 'receive-form':{
        const s=part(id),qty=integer(x.qty,999999,1),price=integer(x.price);
        ensure(s.qty+qty<=999999,'Số lượng vượt sức chứa của kho.');
        ops.moves.push({id,at:now(),qty,price,source:clean(x.source)});
        s.qty+=qty;s.price=price;msg='Đã nhập '+qty+' '+s.unit+'.';break;
      }
      default:throw new Error('Biểu mẫu không hợp lệ.');
    }
  },!techAction);
  finish(msg,go,focus);after?.();
}


// Kết nối ví tùy chọn. Khi tải trang, chỉ đọc lại quyền từng cấp trong phiên hiện tại.
// Tài khoản MetaMask tách biệt với hai tài khoản thực thi sổ cục bộ.
paths.wallet='M20 8V6H5a2 2 0 0 1 0-4h13v4M3 4v15a2 2 0 0 0 2 2h15v-5m1-6h-5a3 3 0 1 0 0 6h5zM16 13h.1';
const wallet=(()=>{
  const key=KEY+'.walletSession';
  const names={1:'Ethereum',11155111:'Sepolia',31337:'Mạng cục bộ',1337:'Mạng cục bộ',
    10:'Optimism',137:'Polygon',42161:'Arbitrum One',8453:'Base',56:'BNB Smart Chain'};
  const label=id=>names[id]||'Mạng '+id;
  let announced,provider,account='',chain='',waiting=false,version=0;
  function remember(on){try{if(on)sessionStorage.setItem(key,'1');else sessionStorage.removeItem(key);}catch{}}
  function remembered(){try{return sessionStorage.getItem(key)==='1';}catch{return false;}}
  function chainId(hex){
    ensure(typeof hex==='string'&&/^0x[0-9a-f]{1,64}$/i.test(hex)&&BigInt(hex)>0n,'Không đọc được mạng.');
    return BigInt(hex).toString();
  }
  async function request(p,method,params=[]){
    let timer;
    try{
      const ms=['eth_accounts','eth_chainId'].includes(method)?12000:90000;
      const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject({code:'timeout'}),ms);});
      return await Promise.race([p.request({method,params}),timeout]);
    }finally{clearTimeout(timer);}
  }
  function problemText(err){
    const map={'4001':'Bạn đã từ chối kết nối MetaMask.','-32002':'Có yêu cầu đang chờ. Hãy mở MetaMask để xử lý.',
      '4100':'MetaMask chưa cấp quyền cho trang này.','timeout':'Đã hết thời gian chờ. Hãy kiểm tra tiện ích MetaMask.'};
    return map[err?.code]||'Chưa kết nối được MetaMask. Kiểm tra tiện ích và thử lại.';
  }
  function findProvider(){
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    if(announced)return announced;
    const eth=window.ethereum;
    const list=Array.isArray(eth?.providers)?eth.providers:[eth];
    return list.find(p=>p?.isMetaMask&&!p?.isRabby&&!p?.isBraveWallet&&!p?.isCoinbaseWallet&&typeof p.request==='function');
  }
  function paint(){
    const btn=$('#wallet');
    const text=waiting?'Đang kết nối…':account?shortWallet(account):'Kết nối MetaMask';
    btn.querySelector('span').textContent=text;
    btn.classList.toggle('connected',!!account);
    btn.disabled=waiting;
    btn.title=account?'MetaMask · '+account+' · '+label(chain):text;
    btn.setAttribute('aria-label',btn.title);
    if($('#wallet-sheet')&&$('#modal').open){
      if(account)details();else closeBox();
    }
    const slot=$('#approval-slot');
    if(slot&&$('#modal').open)showApproval(ticket(slot.dataset.ticket));
  }
  function clear(){
    version++;
    for(const [name,fn] of Object.entries(events)){
      try{provider?.removeListener?.(name,fn);}catch{}
    }
    account=chain='';provider=null;waiting=false;remember(false);paint();
  }
  function off(){clear();toast('Đã ngắt ví trong ứng dụng.');}
  const events={
    accountsChanged(list){
      if(!provider||waiting)return;
      if(!Array.isArray(list)||!list.length){clear();toast('Ví đã ngừng chia sẻ tài khoản.');return;}
      try{
        const a=ChainTools.getAddress(list[0]);
        if(a!==account){version++;account=a;paint();toast('Đã đổi tài khoản MetaMask.');}
      }catch{clear();}
    },
    chainChanged(hex){
      if(!provider||waiting)return;
      try{
        const id=chainId(hex);
        if(id!==chain){version++;chain=id;paint();toast('Đã chuyển sang '+label(id)+'.');}
      }catch{clear();}
    },
    disconnect(){clear();toast('MetaMask đã ngắt kết nối.');}
  };
  async function connect(silent=false,inline=false){
    if(waiting||account)return;
    let p;
    try{p=findProvider();}catch{}
    if(!p){
      if(inline)throw new Error('Không tìm thấy MetaMask. Hãy bật tiện ích MetaMask trong trình duyệt rồi thử lại.');
      if(!silent)dialog('Chưa tìm thấy MetaMask',`<div class="body">
        <p>Mở trang Live Server trong trình duyệt đã bật tiện ích MetaMask. Bạn vẫn có thể quản lý thiết bị khi chưa kết nối ví.</p>
        <div><a class="wallet-link" href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer">Tải MetaMask từ trang chính thức ↗</a></div>
        <footer>${button('close','Đóng')}${primary('walletRetry','Thử lại','','redo')}</footer></div>`);
      return;
    }
    waiting=true;paint();
    const id=++version;
    try{
      const list=await request(p,silent?'eth_accounts':'eth_requestAccounts');
      if(id!==version)return;
      if(!Array.isArray(list)||!list.length){clear();if(inline)throw Object.assign(new Error('Hãy chọn tài khoản trong MetaMask.'),{code:'NO_ACCOUNT'});if(!silent)toast('Chưa chọn tài khoản trong MetaMask.');return;}
      const addr=ChainTools.getAddress(list[0]),network=chainId(await request(p,'eth_chainId'));
      if(id!==version)return;
      provider=p;
      for(const [name,fn] of Object.entries(events))p.on?.(name,fn);
      waiting=false;account=addr;chain=network;remember(true);paint();
      if(!silent)toast('Đã kết nối MetaMask · '+shortWallet(addr));
    }catch(err){
      console.warn('Kết nối ví không thành công:',err?.message||err?.code||'không xác định');
      if(id===version){clear();if(!inline&&!silent)toast(problemText(err));}
      if(inline)throw new Error(err?.code==='NO_ACCOUNT'?err.message:problemText(err));
    }
  }
  function details(){
    dialog('Ví MetaMask',`<div class="body" id="wallet-sheet">
      <div>${tag('Đã kết nối','green')}</div>
      <div><small>Tài khoản</small><b class="wallet-address">${esc(account)}</b></div>
      <div><small>Mạng đang chọn</small><b>${esc(label(chain))} · ${esc(chain)}</b></div>
      <p class="callout">Ngắt kết nối tại đây chỉ kết thúc phiên ví trong ứng dụng. Bạn có thể quản lý quyền truy cập của trang trong MetaMask.</p>
      <footer>${button('walletOff','Ngắt kết nối')}${primary('go','Phiếu bảo trì','records','file')}</footer>
    </div>`);
  }
  function start(){
    window.addEventListener('eip6963:announceProvider',e=>{
      const d=e.detail;
      if(d?.info?.rdns==='io.metamask'&&typeof d.provider?.request==='function'){
        announced=d.provider;
        if(remembered()&&!account&&!waiting)queueMicrotask(()=>connect(true));
      }
    });
    window.dispatchEvent(new Event('eip6963:requestProvider'));
    if(remembered())connect(true);
    window.addEventListener('ethereum#initialized',()=>{if(remembered())connect(true);});
  }
  function open(){if(account)details();else void connect();}
  async function ensureConnected(){
    if(account)return;
    ensure(!waiting,'MetaMask đang kết nối. Hãy mở tiện ích để hoàn tất rồi thử lại.');
    await connect(false,true);
    ensure(account,'Hãy kết nối MetaMask rồi thử lại.');
  }
  const snapshot=()=>({account,chain,version});
  return {start,open,off,ensureConnected,snapshot,label,request:(method,params)=>request(provider,method,params)};
})();
const shortWallet=a=>a.slice(0,6)+'…'+a.slice(-4);

// Mỗi phiếu mới được neo bằng một giao dịch MetaMask vào Hardhat cục bộ.
// Hồ sơ đầy đủ và kho vẫn ở trình duyệt; bằng chứng ngoài chuỗi chỉ là mã băm.
function chainForPending(p){
  const s=wallet.snapshot(),cfg=window.BAOTRI_CHAIN;
  ensure(s.account,'Hãy kết nối MetaMask trước khi ghi hoặc khôi phục phiếu.');
  ensure(s.chain==='31337','Hãy chọn mạng Hardhat Localhost (chain ID 31337) trong MetaMask.');
  ensure(cfg&&cfg.chainId===31337&&/^0x[0-9a-f]{40}$/i.test(cfg.address||''),'Hãy khởi động Hardhat và chạy npm run deploy, rồi tải lại trang.');
  if(p){
    ensure(ChainTools.getAddress(s.account)===ChainTools.getAddress(p.account),'Phiếu chờ dùng ví '+shortWallet(p.account)+'. Bạn đang chọn '+shortWallet(s.account)+'. Hãy đổi tài khoản trong MetaMask rồi bấm khôi phục lại.');
    ensure(ChainTools.getAddress(cfg.address)===ChainTools.getAddress(p.contract),'Địa chỉ hợp đồng đã thay đổi. Cần đối chiếu yêu cầu chờ trước khi tiếp tục.');
  }
  return BaoTriChain.create({request:(method,params)=>wallet.request(method,params),tools:ChainTools,config:cfg,account:s.account});
}
async function preparePending(event,jobId){
  await wallet.ensureConnected();
  const chain=chainForPending();
  await chain.verifyNetwork();
  ensure(localStorage.getItem(KEY)===lastSaved,'Dữ liệu đã đổi ở thẻ khác. Tải lại trang trước khi ghi.');
  const s=wallet.snapshot(),cfg=window.BAOTRI_CHAIN,p=normalize(event);
  const pending={version:1,base:ChainTools.id(lastSaved||''),account:s.account,contract:cfg.address,
    event,jobId,ticketKey:ChainTools.id(p.ticket),assetKey:ChainTools.id(p.id),digest:digest(p),txHash:null};
  localStorage.setItem(PENDING_KEY,JSON.stringify(pending));
  return pending;
}
async function submitPending(p){
  const chain=chainForPending(p);
  try{
    return await chain.record(p,hash=>{
      p.txHash=hash;
      localStorage.setItem(PENDING_KEY,JSON.stringify(p));
    });
  }catch(e){
    if((e.code==='REJECTED'&&!p.ambiguous)||e.code==='TX_FAILED'){
      localStorage.removeItem(PENDING_KEY);
      throw e;
    }
    p.ambiguous=true;
    localStorage.setItem(PENDING_KEY,JSON.stringify(p));
    throw new Error((e.message||'Không kiểm tra được giao dịch.')+' Yêu cầu được giữ lại; hãy kết nối lại ví và chọn Khôi phục phiếu chờ.');
  }
}
async function recoverPending(){
  const p=getPending();
  ensure(p&&p.version===1&&p.event?.type==='record','Không có phiếu chờ hợp lệ.');
  const already=ticket(p.event.ticket);
  if(already?.proof?.digest===p.digest&&already.proof.contract.toLowerCase()===p.contract.toLowerCase()){
    localStorage.removeItem(PENDING_KEY);if($('#modal').open)closeBox();goto('records');showTicket(p.event.ticket);return;
  }
  ensure(ChainTools.id(lastSaved||'')===p.base,'Sổ đã thay đổi sau yêu cầu này. Cần đối chiếu thủ công trước khi khôi phục.');
  const e=p.event,record=normalize(e);
  ensure(ChainTools.id(record.ticket)===p.ticketKey&&ChainTools.id(record.id)===p.assetKey&&digest(record)===p.digest,'Phiếu chờ đã bị thay đổi.');
  ensure(!ticket(e.ticket),'Phiếu đã có trong sổ. Hãy kiểm tra trước khi tiếp tục.');
  await wallet.ensureConnected();
  recoveringPending=true;
  try{
    await change(async()=>{
      const j=p.jobId?job(p.jobId):null,employee=tech(e.extra?.techId);
      ensure(employee?.active,'Kỹ thuật viên không còn hoạt động. Cần đối chiếu phiếu chờ.');
      checkWork(e.id,employee.id,j?.id);
      ensure(!p.jobId||j&&j.status==='doing'&&j.asset===e.id,'Trạng thái công việc đã thay đổi. Cần đối chiếu thủ công.');
      ensure(e.at>(ctx.assets.get(e.id)?.records.at(-1)?.at||0)&&e.at<=now(),errors.BAD_TIME);
      for(const line of e.extra.lines){const s=part(line.id);ensure(s&&s.qty>=line.qty,'Kho đã thay đổi. Cần đối chiếu phiếu chờ.');}
      const proof=await submitPending(p);
      await commit({...e,proof});
      for(const line of e.extra.lines)part(line.id).qty-=line.qty;
      if(j){j.status='done';j.ticket=e.ticket;j.log.push({t:now(),text:'Hoàn tất · '+e.ticket});}
    });
    localStorage.removeItem(PENDING_KEY);
  }finally{recoveringPending=false;}
  if($('#modal').open)closeBox();
  goto('records');toast('Đã khôi phục phiếu '+e.ticket+'.');showTicket(e.ticket);
}

// Ký xác nhận bản tóm tắt phiếu. Tách riêng thao tác xem và ký.
// Chỉ gọi MetaMask khi người dùng bấm nút xác nhận trong hộp thoại.
const approval=p=>ops.approvals?.find(a=>a.ticket===p.ticket);
function receiptData(p,a){
  const message={
    trang:a.origin,maPhieu:p.ticket,maThietBi:p.id,tenThietBi:ctx.assets.get(p.id).name,
    thucHien:new Date(p.at*1000).toISOString(),ghiNhan:new Date(p.block.time*1000).toISOString(),
    donVi:p.unit,noiDung:p.work,linhKien:p.part,
    tienCongVND:p.extra?String(p.extra.labor):'Chưa ghi',tienVatTuVND:p.extra?String(materials(p)):'Chưa ghi',
    tongChiPhiVND:p.extra?String(total(p)):'Chưa ghi',kyLuc:new Date(a.time*1000).toISOString()
  };
  return {
    domain:{name:'Sổ bảo trì thiết bị · Nhóm 7',version:'1',chainId:a.chain},
    primaryType:'XacNhanPhieuBaoTri',
    types:{
      EIP712Domain:[{name:'name',type:'string'},{name:'version',type:'string'},{name:'chainId',type:'uint256'}],
      XacNhanPhieuBaoTri:Object.keys(message).map(name=>({name,type:'string'}))
    },message
  };
}
function validApproval(p,a){
  try{
    const {domain,types,message}=receiptData(p,a);
    const signer=ChainTools.verifyTypedData(domain,{XacNhanPhieuBaoTri:types.XacNhanPhieuBaoTri},message,a.signature);
    return signer===ChainTools.getAddress(a.address);
  }catch{return false;}
}
function showApproval(p){
  const slot=$('#approval-slot'),a=approval(p),{account}=wallet.snapshot();
  if(!slot)return;
  slot.innerHTML='';
  if(a){
    slot.innerHTML=validApproval(p,a)?
      `<div class="callout green signed">${icon('check')}<div><b title="${esc(a.address)}">Chữ ký hợp lệ · ${esc(shortWallet(a.address))}</b><small>${dateTime(a.time)} · ${esc(wallet.label(a.chain))}</small></div></div>`:
      '<div class="callout red">Chữ ký không khớp với nội dung phiếu.</div>';
  }else if(account&&writeAccess()){
    slot.innerHTML=`<div class="sign-row"><small>MetaMask · ${esc(shortWallet(account))}</small>${button('signReview','Ký phiếu','edit','secondary compact',p.ticket)}</div>`;
  }
}
function attachTicket(p){
  const slot=document.createElement('div');
  slot.id='approval-slot';slot.dataset.ticket=p.ticket;
  $('#modal .signature').before(slot);
  showApproval(p);
}
let pendingReview=null;
function reviewSign(id){
  requireWrite();
  const p=ticket(id),session=wallet.snapshot();
  ensure(session.account&&p&&!approval(p),'Hãy kiểm tra lại ví và phiếu.');
  pendingReview={id,...session};
  dialog('Ký xác nhận '+id,`<div class="body">
    <div class="callout">MetaMask sẽ hiển thị thông tin phiếu để bạn kiểm tra. Chữ ký lưu trong sổ trên trình duyệt này. Thao tác không chuyển tiền hay gửi giao dịch.</div>
    ${pairs([['Tài khoản',shortWallet(session.account)],['Mạng',wallet.label(session.chain)],['Thiết bị',assetText(p.id)],['Thực hiện lúc',dateTime(p.at)],['Công việc',p.work],['Đơn vị',p.unit],['Linh kiện',p.part],['Tổng chi phí',cost(p)]])}
    <p id="sign-status" role="status"></p><p id="error" role="alert" class="error"></p>
    <footer>${button('ticketView','Quay lại','','secondary',id)}${primary('signConfirm','Ký bằng MetaMask',id,'wallet')}</footer>
  </div>`);
}
async function confirmSign(id){
  requireWrite();
  const p=ticket(id),ref=pendingReview;
  const same=()=>ref?.id===id&&ref.version===wallet.snapshot().version&&!!wallet.snapshot().account;
  ensure(same(),'Ví đã thay đổi. Quay lại phiếu và kiểm tra tài khoản trước khi ký.');
  ensure(!approval(p)&&localStorage.getItem(KEY)===lastSaved,'Phiếu đã thay đổi. Tải lại trang và kiểm tra lại.');
  const meta={ticket:id,address:ref.account,chain:ref.chain,origin:location.origin,time:now()};
  const status=$('#sign-status'),btn=$('[data-act=signConfirm]');
  status.textContent='Đang chờ bạn xác nhận trong MetaMask…';
  btn.disabled=true;$('#error').textContent='';
  try{
    const request=receiptData(p,meta);
    const signature=await wallet.request('eth_signTypedData_v4',[meta.address,JSON.stringify(request)]);
    ensure(same(),'Ví đã thay đổi.');
    const [accounts,network]=await Promise.all([wallet.request('eth_accounts'),wallet.request('eth_chainId')]);
    ensure(same()&&ChainTools.getAddress(accounts[0])===meta.address&&BigInt(network).toString()===meta.chain,'Ví đã thay đổi.');
    meta.signature=signature;
    ensure(validApproval(p,meta),'Chữ ký không hợp lệ.');
  }catch(err){
    if(err?.code===4001)throw new Error('Bạn đã từ chối ký. Phiếu vẫn giữ nguyên.');
    if(err?.code===-32002||err?.code==='timeout')throw new Error('Kiểm tra yêu cầu đang chờ trong MetaMask rồi thử lại.');
    throw new Error('Không xác minh được chữ ký. Hãy kiểm tra tài khoản và mạng.');
  }finally{status.textContent='';btn.disabled=false;}
  await change(()=>{
    ensure(same()&&!approval(p),'Kiểm tra lại tài khoản và phiếu trước khi ký.');
    (ops.approvals??=[]).push(meta);
  });
  pendingReview=null;showTicket(id);
}

// Sự kiện giao diện
async function action(el){
  const act=el.dataset.act,v=el.dataset.val||'';
  if(act==='menu'){document.body.classList.toggle('menu');return;}
  document.body.classList.remove('menu');
  if(act==='reload')return location.reload();
  if(act==='close')return closeBox();
  if(act==='theme'){
    const value=document.documentElement.dataset.theme==='dark'?'light':'dark';
    theme(value);localStorage.setItem(OLD_KEY+'.theme',value);return;
  }
  if(!ctx||problem)return;
  if(act==='wallet')return wallet.open();
  if(act==='walletOff')return wallet.off();
  if(act==='walletRetry'){closeBox();return wallet.open();}
  if(act==='recoverPending')return recoverPending();
  if(act==='signReview')return reviewSign(v);
  if(act==='signConfirm')return confirmSign(v);
  if(el.dataset.page)return goto(el.dataset.page);
  switch(act){
    case 'flip':listPage+=Number(v);refreshList();$('.listing').scrollIntoView({block:'start'});return;
    case 'stat':{const [p,f]=v.split(':');return goto(p,'',f||'');}
    case 'go':return goto(v);
    case 'alerts':return dialog('Thông báo',`<div class="body alerts">${feed(reminders())}</div>`);
    case 'back':return back();
    case 'history':return goto('history',v);
    case 'add':case 'editAsset':return assetForm(v);
    case 'pause':return formBox('pause-form',profile(v).paused?'Mở lại thiết bị':'Tạm ngưng thiết bị',`<p class="wide">${esc(assetText(v))} · Lịch sử vẫn được giữ nguyên.</p>`,'Xác nhận',v);
    case 'loanNew':case 'handoffNew':return moveForm(act==='loanNew',v);
    case 'loanView':return showLoan(v);
    case 'handoffView':return showHandoff(v);
    case 'return':return returnForm(v);
    case 'renew':return renewForm(v);
    case 'day':day=v;month=day.slice(0,7);return render();
    case 'move':month=moveMonth(month,Number(v));day=month+'-01';return render();
    case 'today':month=today().slice(0,7);day=today();return render();
    case 'plan':return jobForm('',v);
    case 'planAsset':return jobForm(v,ctx.assets.get(v).due&&!overdue(ctx.assets.get(v))?iso(ctx.assets.get(v).due):today());
    case 'jobNew':return jobForm(v);
    case 'jobEdit':return jobForm('','',v);
    case 'jobView':return showJob(v);
    case 'jobCancel':return formBox('cancel-form','Hủy công việc '+v,note('reason','Lý do hủy','',true),'Xác nhận hủy',v,'',true);
    case 'start':{
      const j=job(v);
      await change(()=>{
        ensure(j.status==='ready','Công việc chưa có người nhận.');
        checkWork(j.asset,j.techId,j.id);
        j.status='doing';j.log.push({t:now(),text:'Bắt đầu xử lý · '+tech(j.techId).name});
      });
      render();return showJob(v);
    }
    case 'complete':return ticketForm(job(v).asset,v);
    case 'new':return ticketForm(v);
    case 'ticketView':return showTicket(v);
    case 'verify':return ticketForm('','',v);
    case 'addLine':{
      ensure(document.querySelectorAll('.supply').length<6,'Mỗi phiếu tối đa 6 loại linh kiện.');
      $('.supply-list').insertAdjacentHTML('beforeend',stockLine());
      $('.supply-list').lastElementChild.querySelector('select').focus();return;
    }
    case 'removeLine':el.closest('.supply').remove();return updateCost();
    case 'techEdit':return techForm(v);
    case 'assigned':return goto('jobs','','open',v);
    case 'partNew':case 'partEdit':return partForm(v);
    case 'receive':return receiveForm(v);
    case 'stockView':return showStock(v);
    case 'csv':return exportReport();
    case 'clear':return goto('report');
    case 'print':if(page==='report'&&!$('#modal').open)aggregates();return window.print();
  }
}
function listen(){
  document.addEventListener('click',e=>{
    const el=e.target.closest('[data-act],[data-page]');
    if(el){e.preventDefault();task(()=>action(el));}
  });
  document.addEventListener('submit',e=>{e.preventDefault();task(()=>onSubmit(e.target));});
  $('#modal').addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  $('#modal').addEventListener('input',()=>{
    if($('#result'))$('#result').textContent='';
    if($('#error'))$('#error').textContent='';
    updateCost();
  });
  document.addEventListener('input',e=>{if(e.target.id==='q'){query=e.target.value;listPage=0;refreshList();}});
  document.addEventListener('change',e=>{
    const t=e.target;
    if(t.id==='limitRows'){limitRows=Number(t.value);listPage=0;refreshList();$('.listing').scrollIntoView({block:'start'});}
    if(t.id==='filter'){filter=t.value;listPage=0;refreshList();}
    if(t.id==='personFilter'){personFilter=t.value;listPage=0;refreshList();}
    if(t.id==='role'&&ctx&&!problem)render();
    if(['from','to','reportAsset'].includes(t.id)){report[t.id==='reportAsset'?'asset':t.id]=t.value;refreshList();}
    if(t.name==='asset')custodyHint();
    if(t.name==='outcome')$('#damaged').hidden=t.value!=='broken';
    if(t.name==='techId'&&$('#ticket-form'))$('#ticket-form [name=unit]').value=tech(t.value)?.unit||'';
    if(t.name==='sku')updateCost();
  });
  window.addEventListener('storage',e=>{
    if((e.key===KEY||e.key===null)&&lastSaved!==localStorage.getItem(KEY))toast('Dữ liệu đã đổi ở thẻ khác. Hãy tải lại trang.');
  });
  window.addEventListener('keydown',e=>{
    if(e.key==='Escape')document.body.classList.remove('menu');
    if(e.key==='/'&&!$('#modal').open&&!/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)&&ctx&&!busy&&!problem){
      e.preventDefault();goto('lookup');$('#q').focus();
    }
  });
  setInterval(()=>{if(ctx&&!problem&&!busy&&!$('#modal').open&&$('#date').textContent!==displayDate(now()))render();},30000);
}
window.addEventListener('DOMContentLoaded',async()=>{
  document.querySelectorAll('[data-icon]').forEach(el=>el.innerHTML=icon(el.dataset.icon));
  listen();busy=true;
  try{
    theme(localStorage.getItem(OLD_KEY+'.theme')||'light');
    await openStore();render();wallet.start();
  }catch(err){
    console.error(err);problem=true;
    $('#main').innerHTML=`<section class="card record"><h2>Chưa mở được sổ bảo trì</h2><p class="callout red">${esc(errorText(err))}</p>
    <p>Kiểm tra quyền lưu trữ của trang và thử mở lại. Dữ liệu hiện có được giữ nguyên.</p>${button('reload','Thử lại','redo')}</section>`;
  }finally{busy=false;}
});



// #region Mã nguồn Solidity để đọc và đối chiếu. Khi chạy, ứng dụng dùng bytecode biên dịch sẵn.
// // SPDX-License-Identifier: MIT
// pragma solidity 0.8.28;
// 
// import "@openzeppelin/contracts/access/AccessControl.sol";
// 
// /// Sổ bảo trì cho mạng thử nghiệm. Đơn vị và linh kiện chỉ xuất hiện trong bản băm.
// contract Maintenance is AccessControl {
//     bytes32 public constant TECH = keccak256("TECH");
//     struct Asset {
//         uint32 cycleDays;
//         uint64 last;
//     }
//     struct Record {
//         bytes32 ticket;
//         bytes32 digest;
//         address author;
//         uint64 performed;
//         uint64 recorded;
//     }
//     mapping(bytes32 => Asset) public assets;
//     mapping(bytes32 => Record[]) private history;
//     mapping(bytes32 => bool) public used;
//     event Registered(bytes32 indexed id, uint32 cycleDays);
//     event Logged(bytes32 indexed id, uint256 indexed index, bytes32 indexed ticket,
//                  bytes32 digest, address author, uint64 performed, uint64 recorded);
// 
//     constructor() { _grantRole(DEFAULT_ADMIN_ROLE, msg.sender); }
// 
//     function register(bytes32 id, uint32 cycle) external onlyRole(DEFAULT_ADMIN_ROLE) {
//         require(id != 0 && cycle > 0 && cycle <= 3650, "BAD_ASSET");
//         require(assets[id].cycleDays == 0, "DUP_ASSET");
//         assets[id] = Asset(cycle, 0);
//         emit Registered(id, cycle);
//     }
// 
//     /// Mỗi mã phiếu được dùng một lần trong toàn bộ hợp đồng.
//     function append(bytes32 id, bytes32 ticket, bytes32 digest, uint64 at) external onlyRole(TECH) {
//         Asset storage a = assets[id];
//         require(a.cycleDays > 0, "UNKNOWN");
//         require(ticket != 0 && digest != 0, "EMPTY");
//         require(!used[ticket], "DUP_TICKET");
//         require(at > a.last && at <= block.timestamp, "BAD_TIME");
//         used[ticket] = true;
//         a.last = at;
//         uint256 index = history[id].length;
//         uint64 nowAt = uint64(block.timestamp);
//         history[id].push(Record(ticket, digest, msg.sender, at, nowAt));
//         emit Logged(id, index, ticket, digest, msg.sender, at, nowAt);
//     }
// 
//     function count(bytes32 id) external view returns(uint256) { return history[id].length; }
//     function get(bytes32 id, uint256 i) external view returns(Record memory) { return history[id][i]; }
//     function verify(bytes32 id, uint256 i, bytes32 digest) external view returns(bool) {
//         return i < history[id].length && history[id][i].digest == digest;
//     }
//     /// 0 nghĩa là chưa có mốc bảo trì.
//     function due(bytes32 id) external view returns(uint256) {
//         Asset memory a = assets[id];
//         require(a.cycleDays > 0, "UNKNOWN");
//         return a.last == 0 ? 0 : uint256(a.last) + uint256(a.cycleDays) * 1 days;
//     }
// }
// 
// #endregion

// #region Bytecode và thư viện dùng ngoại tuyến

// Phần biên dịch sẵn từ Maintenance.sol (Solidity 0.8.28, Cancun).
const artifact = {"abi":[{"inputs":[],"stateMutability":"nonpayable","type":"constructor"},{"inputs":[],"name":"AccessControlBadConfirmation","type":"error"},{"inputs":[{"internalType":"address","name":"account","type":"address"},{"internalType":"bytes32","name":"neededRole","type":"bytes32"}],"name":"AccessControlUnauthorizedAccount","type":"error"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"bytes32","name":"id","type":"bytes32"},{"indexed":true,"internalType":"uint256","name":"index","type":"uint256"},{"indexed":true,"internalType":"bytes32","name":"ticket","type":"bytes32"},{"indexed":false,"internalType":"bytes32","name":"digest","type":"bytes32"},{"indexed":false,"internalType":"address","name":"author","type":"address"},{"indexed":false,"internalType":"uint64","name":"performed","type":"uint64"},{"indexed":false,"internalType":"uint64","name":"recorded","type":"uint64"}],"name":"Logged","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"bytes32","name":"id","type":"bytes32"},{"indexed":false,"internalType":"uint32","name":"cycleDays","type":"uint32"}],"name":"Registered","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"bytes32","name":"role","type":"bytes32"},{"indexed":true,"internalType":"bytes32","name":"previousAdminRole","type":"bytes32"},{"indexed":true,"internalType":"bytes32","name":"newAdminRole","type":"bytes32"}],"name":"RoleAdminChanged","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"bytes32","name":"role","type":"bytes32"},{"indexed":true,"internalType":"address","name":"account","type":"address"},{"indexed":true,"internalType":"address","name":"sender","type":"address"}],"name":"RoleGranted","type":"event"},{"anonymous":false,"inputs":[{"indexed":true,"internalType":"bytes32","name":"role","type":"bytes32"},{"indexed":true,"internalType":"address","name":"account","type":"address"},{"indexed":true,"internalType":"address","name":"sender","type":"address"}],"name":"RoleRevoked","type":"event"},{"inputs":[],"name":"DEFAULT_ADMIN_ROLE","outputs":[{"internalType":"bytes32","name":"","type":"bytes32"}],"stateMutability":"view","type":"function"},{"inputs":[],"name":"TECH","outputs":[{"internalType":"bytes32","name":"","type":"bytes32"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"bytes32","name":"id","type":"bytes32"},{"internalType":"bytes32","name":"ticket","type":"bytes32"},{"internalType":"bytes32","name":"digest","type":"bytes32"},{"internalType":"uint64","name":"at","type":"uint64"}],"name":"append","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"bytes32","name":"","type":"bytes32"}],"name":"assets","outputs":[{"internalType":"uint32","name":"cycleDays","type":"uint32"},{"internalType":"uint64","name":"last","type":"uint64"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"bytes32","name":"id","type":"bytes32"}],"name":"count","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"bytes32","name":"id","type":"bytes32"}],"name":"due","outputs":[{"internalType":"uint256","name":"","type":"uint256"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"bytes32","name":"id","type":"bytes32"},{"internalType":"uint256","name":"i","type":"uint256"}],"name":"get","outputs":[{"components":[{"internalType":"bytes32","name":"ticket","type":"bytes32"},{"internalType":"bytes32","name":"digest","type":"bytes32"},{"internalType":"address","name":"author","type":"address"},{"internalType":"uint64","name":"performed","type":"uint64"},{"internalType":"uint64","name":"recorded","type":"uint64"}],"internalType":"struct Maintenance.Record","name":"","type":"tuple"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"bytes32","name":"role","type":"bytes32"}],"name":"getRoleAdmin","outputs":[{"internalType":"bytes32","name":"","type":"bytes32"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"bytes32","name":"role","type":"bytes32"},{"internalType":"address","name":"account","type":"address"}],"name":"grantRole","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"bytes32","name":"role","type":"bytes32"},{"internalType":"address","name":"account","type":"address"}],"name":"hasRole","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"bytes32","name":"id","type":"bytes32"},{"internalType":"uint32","name":"cycle","type":"uint32"}],"name":"register","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"bytes32","name":"role","type":"bytes32"},{"internalType":"address","name":"callerConfirmation","type":"address"}],"name":"renounceRole","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"bytes32","name":"role","type":"bytes32"},{"internalType":"address","name":"account","type":"address"}],"name":"revokeRole","outputs":[],"stateMutability":"nonpayable","type":"function"},{"inputs":[{"internalType":"bytes4","name":"interfaceId","type":"bytes4"}],"name":"supportsInterface","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"bytes32","name":"","type":"bytes32"}],"name":"used","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"},{"inputs":[{"internalType":"bytes32","name":"id","type":"bytes32"},{"internalType":"uint256","name":"i","type":"uint256"},{"internalType":"bytes32","name":"digest","type":"bytes32"}],"name":"verify","outputs":[{"internalType":"bool","name":"","type":"bool"}],"stateMutability":"view","type":"function"}],"bytecode":"0x6080604052348015600e575f5ffd5b5060175f33601c565b5060c2565b5f828152602081815260408083206001600160a01b038516845290915281205460ff1660b9575f838152602081815260408083206001600160a01b03861684529091529020805460ff1916600117905560723390565b6001600160a01b0316826001600160a01b0316847f2f8788117e7eff1d82e926ec794901d17c78024a50270940304540a733656f0d60405160405180910390a450600160bc565b505f5b92915050565b610d09806100cf5f395ff3fe608060405234801561000f575f5ffd5b50600436106100fb575f3560e01c8063a217fddf11610093578063c357f5af11610063578063c357f5af146102ca578063d547741f146102dd578063db31ccca146102f0578063df6a48e314610303575f5ffd5b8063a217fddf1461027b578063b07c411f14610282578063b2c20f4e146102a4578063be77dad8146102b7575f5ffd5b806336568abe116100ce57806336568abe146101da5780637937354c146101ed57806391d148541461020c5780639fda5b661461021f575f5ffd5b806301ffc9a7146100ff57806318ae19c214610127578063248a9ca3146101955780632f2ff15d146101c5575b5f5ffd5b61011261010d366004610b4d565b61032a565b60405190151581526020015b60405180910390f35b61013a610135366004610b74565b610360565b60405161011e91905f60a082019050825182526020830151602083015260018060a01b0360408401511660408301526001600160401b0360608401511660608301526001600160401b03608084015116608083015292915050565b6101b76101a3366004610b94565b5f9081526020819052604090206001015490565b60405190815260200161011e565b6101d86101d3366004610bab565b610418565b005b6101d86101e8366004610bab565b610442565b6101b76101fb366004610b94565b5f9081526002602052604090205490565b61011261021a366004610bab565b61047a565b61025761022d366004610b94565b60016020525f908152604090205463ffffffff81169064010000000090046001600160401b031682565b6040805163ffffffff90931683526001600160401b0390911660208301520161011e565b6101b75f81565b610112610290366004610b94565b60036020525f908152604090205460ff1681565b6101d86102b2366004610be4565b6104a2565b6101d86102c5366004610c0f565b6105ff565b6101126102d8366004610c58565b6108d3565b6101d86102eb366004610bab565b610926565b6101b76102fe366004610b94565b61094a565b6101b77fcc3545f76ed0b2433ac8ea7e1aa041f02f3fbd940b2e5e482edc74aefaf8097c81565b5f6001600160e01b03198216637965db0b60e01b148061035a57506301ffc9a760e01b6001600160e01b03198316145b92915050565b6040805160a0810182525f808252602082018190529181018290526060810182905260808101919091525f8381526002602052604090208054839081106103a9576103a9610c81565b5f9182526020918290206040805160a08101825260049093029091018054835260018101549383019390935260028301546001600160a01b038116918301919091526001600160401b03600160a01b909104811660608301526003909201549091166080820152905092915050565b5f8281526020819052604090206001015461043281610a0b565b61043c8383610a18565b50505050565b6001600160a01b038116331461046b5760405163334bd91960e11b815260040160405180910390fd5b6104758282610aa7565b505050565b5f918252602082815260408084206001600160a01b0393909316845291905290205460ff1690565b5f6104ac81610a0b565b82158015906104c057505f8263ffffffff16115b80156104d45750610e428263ffffffff1611155b6105115760405162461bcd60e51b815260206004820152600960248201526810905117d054d4d15560ba1b60448201526064015b60405180910390fd5b5f8381526001602052604090205463ffffffff161561055e5760405162461bcd60e51b815260206004820152600960248201526811155417d054d4d15560ba1b6044820152606401610508565b60408051808201825263ffffffff80851682525f60208084018281528883526001909152908490209251835491516001600160401b0316640100000000026bffffffffffffffffffffffff199092169216919091171790555183907f4cd739e79e8587e36db96fa1f873ddc3c27fe536578cc3766f0a1a13bbdd5d7d906105f290859063ffffffff91909116815260200190565b60405180910390a2505050565b7fcc3545f76ed0b2433ac8ea7e1aa041f02f3fbd940b2e5e482edc74aefaf8097c61062981610a0b565b5f858152600160205260409020805463ffffffff166106745760405162461bcd60e51b81526020600482015260076024820152662aa725a727aba760c91b6044820152606401610508565b841580159061068257508315155b6106b65760405162461bcd60e51b8152602060048201526005602482015264454d50545960d81b6044820152606401610508565b5f8581526003602052604090205460ff16156107015760405162461bcd60e51b815260206004820152600a60248201526911155417d51250d2d15560b21b6044820152606401610508565b80546001600160401b03640100000000909104811690841611801561072f575042836001600160401b031611155b6107665760405162461bcd60e51b81526020600482015260086024820152674241445f54494d4560c01b6044820152606401610508565b5f858152600360208181526040808420805460ff1916600190811790915585546001600160401b03808a1664010000000081026bffffffffffffffff00000000199093169290921788558c875260028086528488208054865160a0810188528f81528089018f815233828a01818152606084019889524280891660808601908152868c018855968f529b909d209251600485029093019283559051978201979097559951928a01805495518516600160a01b026001600160e01b03199096166001600160a01b03949094169390931794909417909155519690950180549690951667ffffffffffffffff1990961695909517909355519091889184918b917f9e31eb5fc2919ea750ef4e585c4ee5523085c3797ad5ecf661a94317d6a0aca4916108c1918c91908c9089909384526001600160a01b039290921660208401526001600160401b03908116604084015216606082015260800190565b60405180910390a45050505050505050565b5f838152600260205260408120548310801561091e57505f84815260026020526040902080548391908590811061090c5761090c610c81565b905f5260205f20906004020160010154145b949350505050565b5f8281526020819052604090206001015461094081610a0b565b61043c8383610aa7565b5f81815260016020908152604080832081518083019092525463ffffffff81168083526401000000009091046001600160401b031692820192909252906109bd5760405162461bcd60e51b81526020600482015260076024820152662aa725a727aba760c91b6044820152606401610508565b60208101516001600160401b031615610a025780516109e59063ffffffff1662015180610ca9565b81602001516001600160401b03166109fd9190610cc0565b610a04565b5f5b9392505050565b610a158133610b10565b50565b5f610a23838361047a565b610aa0575f838152602081815260408083206001600160a01b03861684529091529020805460ff19166001179055610a583390565b6001600160a01b0316826001600160a01b0316847f2f8788117e7eff1d82e926ec794901d17c78024a50270940304540a733656f0d60405160405180910390a450600161035a565b505f61035a565b5f610ab2838361047a565b15610aa0575f838152602081815260408083206001600160a01b0386168085529252808320805460ff1916905551339286917ff6391f5c32d9c69d2a47ea670b442974b53935d1edc7fd64eb21e047a839171b9190a450600161035a565b610b1a828261047a565b610b495760405163e2517d3f60e01b81526001600160a01b038216600482015260248101839052604401610508565b5050565b5f60208284031215610b5d575f5ffd5b81356001600160e01b031981168114610a04575f5ffd5b5f5f60408385031215610b85575f5ffd5b50508035926020909101359150565b5f60208284031215610ba4575f5ffd5b5035919050565b5f5f60408385031215610bbc575f5ffd5b8235915060208301356001600160a01b0381168114610bd9575f5ffd5b809150509250929050565b5f5f60408385031215610bf5575f5ffd5b82359150602083013563ffffffff81168114610bd9575f5ffd5b5f5f5f5f60808587031215610c22575f5ffd5b84359350602085013592506040850135915060608501356001600160401b0381168114610c4d575f5ffd5b939692955090935050565b5f5f5f60608486031215610c6a575f5ffd5b505081359360208301359350604090920135919050565b634e487b7160e01b5f52603260045260245ffd5b634e487b7160e01b5f52601160045260245ffd5b808202811582820484141761035a5761035a610c95565b8082018082111561035a5761035a610c9556fea2646970667358221220ab643604e04f222a47005394da266a454e49a6b2daf3ea0180b03508705785be64736f6c634300081c0033"};

// Thư viện chạy ngoại tuyến. Không cần sửa phần này.
var ChainTools=(()=>{var hy=Object.create;var $a=Object.defineProperty;var my=Object.getOwnPropertyDescriptor;var py=Object.getOwnPropertyNames;var gy=Object.getPrototypeOf,by=Object.prototype.hasOwnProperty;var Va=(t,e)=>()=>(e||t((e={exports:{}}).exports,e),e.exports),vh=(t,e)=>{for(var s in e)$a(t,s,{get:e[s],enumerable:!0})},Lh=(t,e,s,r)=>{if(e&&typeof e=="object"||typeof e=="function")for(let n of py(e))!by.call(t,n)&&n!==s&&$a(t,n,{get:()=>e[n],enumerable:!(r=my(e,n))||r.enumerable});return t};var Ft=(t,e,s)=>(s=t!=null?hy(gy(t)):{},Lh(e||!t||!t.__esModule?$a(s,"default",{value:t,enumerable:!0}):s,t)),yy=t=>Lh($a({},"__esModule",{value:!0}),t);var wm=Va((Q8,iu)=>{"use strict";var q1=Object.prototype.hasOwnProperty,Qt="~";function na(){}Object.create&&(na.prototype=Object.create(null),new na().__proto__||(Qt=!1));function K1(t,e,s){this.fn=t,this.context=e,this.once=s||!1}function xm(t,e,s,r,n){if(typeof s!="function")throw new TypeError("The listener must be a function");var i=new K1(s,r||t,n),o=Qt?Qt+e:e;return t._events[o]?t._events[o].fn?t._events[o]=[t._events[o],i]:t._events[o].push(i):(t._events[o]=i,t._eventsCount++),t}function Ec(t,e){--t._eventsCount===0?t._events=new na:delete t._events[e]}function Vt(){this._events=new na,this._eventsCount=0}Vt.prototype.eventNames=function(){var e=[],s,r;if(this._eventsCount===0)return e;for(r in s=this._events)q1.call(s,r)&&e.push(Qt?r.slice(1):r);return Object.getOwnPropertySymbols?e.concat(Object.getOwnPropertySymbols(s)):e};Vt.prototype.listeners=function(e){var s=Qt?Qt+e:e,r=this._events[s];if(!r)return[];if(r.fn)return[r.fn];for(var n=0,i=r.length,o=new Array(i);n<i;n++)o[n]=r[n].fn;return o};Vt.prototype.listenerCount=function(e){var s=Qt?Qt+e:e,r=this._events[s];return r?r.fn?1:r.length:0};Vt.prototype.emit=function(e,s,r,n,i,o){var a=Qt?Qt+e:e;if(!this._events[a])return!1;var c=this._events[a],f=arguments.length,u,l;if(c.fn){switch(c.once&&this.removeListener(e,c.fn,void 0,!0),f){case 1:return c.fn.call(c.context),!0;case 2:return c.fn.call(c.context,s),!0;case 3:return c.fn.call(c.context,s,r),!0;case 4:return c.fn.call(c.context,s,r,n),!0;case 5:return c.fn.call(c.context,s,r,n,i),!0;case 6:return c.fn.call(c.context,s,r,n,i,o),!0}for(l=1,u=new Array(f-1);l<f;l++)u[l-1]=arguments[l];c.fn.apply(c.context,u)}else{var d=c.length,h;for(l=0;l<d;l++)switch(c[l].once&&this.removeListener(e,c[l].fn,void 0,!0),f){case 1:c[l].fn.call(c[l].context);break;case 2:c[l].fn.call(c[l].context,s);break;case 3:c[l].fn.call(c[l].context,s,r);break;case 4:c[l].fn.call(c[l].context,s,r,n);break;default:if(!u)for(h=1,u=new Array(f-1);h<f;h++)u[h-1]=arguments[h];c[l].fn.apply(c[l].context,u)}}return!0};Vt.prototype.on=function(e,s,r){return xm(this,e,s,r,!1)};Vt.prototype.once=function(e,s,r){return xm(this,e,s,r,!0)};Vt.prototype.removeListener=function(e,s,r,n){var i=Qt?Qt+e:e;if(!this._events[i])return this;if(!s)return Ec(this,i),this;var o=this._events[i];if(o.fn)o.fn===s&&(!n||o.once)&&(!r||o.context===r)&&Ec(this,i);else{for(var a=0,c=[],f=o.length;a<f;a++)(o[a].fn!==s||n&&!o[a].once||r&&o[a].context!==r)&&c.push(o[a]);c.length?this._events[i]=c.length===1?c[0]:c:Ec(this,i)}return this};Vt.prototype.removeAllListeners=function(e){var s;return e?(s=Qt?Qt+e:e,this._events[s]&&Ec(this,s)):(this._events=new na,this._eventsCount=0),this};Vt.prototype.off=Vt.prototype.removeListener;Vt.prototype.addListener=Vt.prototype.on;Vt.prefixed=Qt;Vt.EventEmitter=Vt;typeof iu<"u"&&(iu.exports=Vt)});var Sm=Va((JI,Tm)=>{var no=1e3,io=no*60,oo=io*60,ci=oo*24,J1=ci*7,X1=ci*365.25;Tm.exports=function(t,e){e=e||{};var s=typeof t;if(s==="string"&&t.length>0)return Q1(t);if(s==="number"&&isFinite(t))return e.long?t2(t):e2(t);throw new Error("val is not a non-empty string or a valid number. val="+JSON.stringify(t))};function Q1(t){if(t=String(t),!(t.length>100)){var e=/^(-?(?:\d+)?\.?\d+) *(milliseconds?|msecs?|ms|seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|w|years?|yrs?|y)?$/i.exec(t);if(e){var s=parseFloat(e[1]),r=(e[2]||"ms").toLowerCase();switch(r){case"years":case"year":case"yrs":case"yr":case"y":return s*X1;case"weeks":case"week":case"w":return s*J1;case"days":case"day":case"d":return s*ci;case"hours":case"hour":case"hrs":case"hr":case"h":return s*oo;case"minutes":case"minute":case"mins":case"min":case"m":return s*io;case"seconds":case"second":case"secs":case"sec":case"s":return s*no;case"milliseconds":case"millisecond":case"msecs":case"msec":case"ms":return s;default:return}}}}function e2(t){var e=Math.abs(t);return e>=ci?Math.round(t/ci)+"d":e>=oo?Math.round(t/oo)+"h":e>=io?Math.round(t/io)+"m":e>=no?Math.round(t/no)+"s":t+"ms"}function t2(t){var e=Math.abs(t);return e>=ci?Ac(t,e,ci,"day"):e>=oo?Ac(t,e,oo,"hour"):e>=io?Ac(t,e,io,"minute"):e>=no?Ac(t,e,no,"second"):t+" ms"}function Ac(t,e,s,r){var n=e>=s*1.5;return Math.round(t/s)+" "+r+(n?"s":"")}});var Cm=Va((XI,Pm)=>{function s2(t){s.debug=s,s.default=s,s.coerce=c,s.disable=o,s.enable=n,s.enabled=a,s.humanize=Sm(),s.destroy=f,Object.keys(t).forEach(u=>{s[u]=t[u]}),s.names=[],s.skips=[],s.formatters={};function e(u){let l=0;for(let d=0;d<u.length;d++)l=(l<<5)-l+u.charCodeAt(d),l|=0;return s.colors[Math.abs(l)%s.colors.length]}s.selectColor=e;function s(u){let l,d=null,h,b;function g(...y){if(!g.enabled)return;let w=g,_=Number(new Date),R=_-(l||_);w.diff=R,w.prev=l,w.curr=_,l=_,y[0]=s.coerce(y[0]),typeof y[0]!="string"&&y.unshift("%O");let x=0;y[0]=y[0].replace(/%([a-zA-Z%])/g,(P,H)=>{if(P==="%%")return"%";x++;let T=s.formatters[H];if(typeof T=="function"){let U=y[x];P=T.call(w,U),y.splice(x,1),x--}return P}),s.formatArgs.call(w,y),(w.log||s.log).apply(w,y)}return g.namespace=u,g.useColors=s.useColors(),g.color=s.selectColor(u),g.extend=r,g.destroy=s.destroy,Object.defineProperty(g,"enabled",{enumerable:!0,configurable:!1,get:()=>d!==null?d:(h!==s.namespaces&&(h=s.namespaces,b=s.enabled(u)),b),set:y=>{d=y}}),typeof s.init=="function"&&s.init(g),g}function r(u,l){let d=s(this.namespace+(typeof l>"u"?":":l)+u);return d.log=this.log,d}function n(u){s.save(u),s.namespaces=u,s.names=[],s.skips=[];let l=(typeof u=="string"?u:"").trim().replace(/\s+/g,",").split(",").filter(Boolean);for(let d of l)d[0]==="-"?s.skips.push(d.slice(1)):s.names.push(d)}function i(u,l){let d=0,h=0,b=-1,g=0;for(;d<u.length;)if(h<l.length&&(l[h]===u[d]||l[h]==="*"))l[h]==="*"?(b=h,g=d,h++):(d++,h++);else if(b!==-1)h=b+1,g++,d=g;else return!1;for(;h<l.length&&l[h]==="*";)h++;return h===l.length}function o(){let u=[...s.names,...s.skips.map(l=>"-"+l)].join(",");return s.enable(""),u}function a(u){for(let l of s.skips)if(i(u,l))return!1;for(let l of s.names)if(i(u,l))return!0;return!1}function c(u){return u instanceof Error?u.stack||u.message:u}function f(){console.warn("Instance method `debug.destroy()` is deprecated and no longer does anything. It will be removed in the next major version of `debug`.")}return s.enable(s.load()),s}Pm.exports=s2});var zt=Va((ls,Ic)=>{ls.formatArgs=n2;ls.save=i2;ls.load=o2;ls.useColors=r2;ls.storage=a2();ls.destroy=(()=>{let t=!1;return()=>{t||(t=!0,console.warn("Instance method `debug.destroy()` is deprecated and no longer does anything. It will be removed in the next major version of `debug`."))}})();ls.colors=["#0000CC","#0000FF","#0033CC","#0033FF","#0066CC","#0066FF","#0099CC","#0099FF","#00CC00","#00CC33","#00CC66","#00CC99","#00CCCC","#00CCFF","#3300CC","#3300FF","#3333CC","#3333FF","#3366CC","#3366FF","#3399CC","#3399FF","#33CC00","#33CC33","#33CC66","#33CC99","#33CCCC","#33CCFF","#6600CC","#6600FF","#6633CC","#6633FF","#66CC00","#66CC33","#9900CC","#9900FF","#9933CC","#9933FF","#99CC00","#99CC33","#CC0000","#CC0033","#CC0066","#CC0099","#CC00CC","#CC00FF","#CC3300","#CC3333","#CC3366","#CC3399","#CC33CC","#CC33FF","#CC6600","#CC6633","#CC9900","#CC9933","#CCCC00","#CCCC33","#FF0000","#FF0033","#FF0066","#FF0099","#FF00CC","#FF00FF","#FF3300","#FF3333","#FF3366","#FF3399","#FF33CC","#FF33FF","#FF6600","#FF6633","#FF9900","#FF9933","#FFCC00","#FFCC33"];function r2(){if(typeof window<"u"&&window.process&&(window.process.type==="renderer"||window.process.__nwjs))return!0;if(typeof navigator<"u"&&navigator.userAgent&&navigator.userAgent.toLowerCase().match(/(edge|trident)\/(\d+)/))return!1;let t;return typeof document<"u"&&document.documentElement&&document.documentElement.style&&document.documentElement.style.WebkitAppearance||typeof window<"u"&&window.console&&(window.console.firebug||window.console.exception&&window.console.table)||typeof navigator<"u"&&navigator.userAgent&&(t=navigator.userAgent.toLowerCase().match(/firefox\/(\d+)/))&&parseInt(t[1],10)>=31||typeof navigator<"u"&&navigator.userAgent&&navigator.userAgent.toLowerCase().match(/applewebkit\/(\d+)/)}function n2(t){if(t[0]=(this.useColors?"%c":"")+this.namespace+(this.useColors?" %c":" ")+t[0]+(this.useColors?"%c ":" ")+"+"+Ic.exports.humanize(this.diff),!this.useColors)return;let e="color: "+this.color;t.splice(1,0,e,"color: inherit");let s=0,r=0;t[0].replace(/%[a-zA-Z%]/g,n=>{n!=="%%"&&(s++,n==="%c"&&(r=s))}),t.splice(r,0,e)}ls.log=console.debug||console.log||(()=>{});function i2(t){try{t?ls.storage.setItem("debug",t):ls.storage.removeItem("debug")}catch{}}function o2(){let t;try{t=ls.storage.getItem("debug")||ls.storage.getItem("DEBUG")}catch{}return!t&&typeof process<"u"&&"env"in process&&(t=void 0),t}function a2(){try{return localStorage}catch{}}Ic.exports=Cm()(ls);var{formatters:c2}=Ic.exports;c2.j=function(t){try{return JSON.stringify(t)}catch(e){return"[UnexpectedJSONParseError]: "+e.message}}});var M_={};vh(M_,{AbiCoder:()=>Yr,Interface:()=>Fo,Mainnet:()=>$t,ZeroHash:()=>vi,buildBlock:()=>Xl,bytesToHex:()=>I,createAccount:()=>rn,createAddressFromPrivateKey:()=>nm,createBlock:()=>li,createCustomCommon:()=>_m,createLegacyTx:()=>di,createVM:()=>Pf,getAddress:()=>is,hexToBytes:()=>se,id:()=>bs,keccak256:()=>at,verifyTypedData:()=>ad});var xy=t=>t/2**32|0,wy=t=>t>>>0;function Oh(t,e,s,r){let n=xy(s),i=wy(s);t.setUint32(e,r?i:n,r),t.setUint32(e+4,r?n:i,r)}function za(t){return t instanceof Uint8Array||ArrayBuffer.isView(t)&&t.constructor.name==="Uint8Array"&&"BYTES_PER_ELEMENT"in t&&t.BYTES_PER_ELEMENT===1}var Mo=t=>t?`"${t}" `:"";function Yt(t,e=""){if(typeof t!="number")throw new TypeError(Mo(e)+"expected number, got "+typeof t);if(!Number.isSafeInteger(t)||t<0)throw new RangeError(Mo(e)+"expected integer >= 0, got "+t);return t}function Ho(t,e="outputLen"){if(Yt(t,e),t>=2**29)throw new RangeError(Mo(e)+"expected fewer than 2^29 bytes");return t}function ud(t,e=""){if(typeof t!="boolean")throw new TypeError(Mo(e)+"expected boolean, got type="+typeof t);return t}function Ps(t,e,s=""){if(za(t)&&(e===void 0||t.length===e))return t;e!==void 0&&Yt(e,"length");let r=za(t),n=e!==void 0?` of length ${e}`:"",i=r?`length=${t.length}`:`type=${typeof t}`,o=Mo(s)+"expected Uint8Array"+n+", got "+i;throw r?new RangeError(o):new TypeError(o)}function qa(t){if(typeof t!="function"||typeof t.create!="function")throw new TypeError("expected hash wrapped by utils.createHasher");if(Object.prototype.hasOwnProperty.call(t,"tupleMode")&&t.tupleMode)throw new TypeError("expected a byte-stream hash");if(Yt(t.outputLen),Yt(t.blockLen),t.outputLen<1||t.blockLen<1)throw new Error("hash blockLen / outputLen must be >= 1")}function Hs(t,e=!0){if(e!==!0&&e!==!1)throw new TypeError('"checkFinished" expected boolean, got type='+typeof e);if(t.destroyed)throw new Error("hash was destroyed");if(e&&t.finished)throw new Error("digest() was already called")}function Gi(t,e){Ps(t,void 0,"output");let s=e.outputLen;if(!(t.length>=s))throw new RangeError('"output" expected length >= '+s)}function Rh(t){return new Int32Array(t.buffer,t.byteOffset,Math.floor(t.byteLength/4))}function Ui(...t){for(let e=0;e<t.length;e++)t[e].fill(0)}function ld(t){return new DataView(t.buffer,t.byteOffset,t.byteLength)}var hd=new Uint8Array(new Uint32Array([287454020]).buffer)[0]===68;function Ey(t){return t<<24&4278190080|t<<8&16711680|t>>>8&65280|t>>>24&255}function _y(t){for(let e=0;e<t.length;e++)t[e]=Ey(t[e]);return t}var $o=hd?t=>t:_y,Gh=typeof Uint8Array.from([]).toHex=="function"&&typeof Uint8Array.fromHex=="function",Ay=Array.from({length:256},(t,e)=>e.toString(16).padStart(2,"0"));function Di(t){if(Ps(t),Gh)return t.toHex();let e=[],s="";for(let r of t)e.push(Ay[r]),e.length===4096&&(s+=e.join(""),e.length=0);return s+e.join("")}function Nh(t){return t>=48&&t<=57?t-48:t>=65&&t<=70?t-55:t>=97&&t<=102?t-87:void 0}function Fi(t){if(typeof t!="string")throw new TypeError("hex string expected, got "+typeof t);if(Gh)try{return Uint8Array.fromHex(t)}catch(n){throw n instanceof SyntaxError?new RangeError(n.message):n}let e=t.length,s=e/2;if(e%2)throw new RangeError("hex string expected, got unpadded hex of length "+e);let r=new Uint8Array(s);for(let n=0,i=0;n<s;n++,i+=2){let o=Nh(t.charCodeAt(i)),a=Nh(t.charCodeAt(i+1));if(o===void 0||a===void 0){let c=t[i]+t[i+1];throw new RangeError('hex string expected, got non-hex character "'+c+'" at index '+i)}r[n]=o*16+a}return r}function Cs(t){if(typeof t!="string")throw new TypeError("string expected");let e=new TextEncoder().encode(t);try{return new Uint8Array(e)}finally{Ui(e)}}function Uh(...t){let e=0;for(let r=0;r<t.length;r++){let n=t[r];Ps(n),e+=n.length}let s=new Uint8Array(e);for(let r=0,n=0;r<t.length;r++){let i=t[r];s.set(i,n),n+=i.length}return s}function Dh(t,e){try{return Ho(t.outputLen),t.update(e).digest()}catch(s){throw t.destroy(),s}}function md(t){let e;try{return e=new Uint8Array(Ho(t.outputLen)),t.digestInto(e),e}catch(s){throw e&&Ui(e),t.destroy(),s}}function Mi(t,e,s,r=!1){let n=Uint8Array.prototype,i=Object.getPrototypeOf,o=ArrayBuffer.isView,a=Object.prototype.hasOwnProperty,c=Object.getOwnPropertyDescriptor(i(n),Symbol.toStringTag).get;return Object.freeze(Object.assign((u,l)=>r&&l!==void 0||!o(u)||i(u)!==n||c.call(u)!=="Uint8Array"||a.call(u,"length")||a.call(u,"buffer")||a.call(u,"byteOffset")||a.call(u,"byteLength")||u.length>e?t(u,l):s(u,u.length),t))}function Iy(t,e,s){let r=e(void 0);return t.outputLen=r.outputLen,t.blockLen=r.blockLen,t.canXOF=r.canXOF,t.create=n=>e(n),s&&Object.assign(t,s),Object.freeze(t)}function Hi(t,e){return Iy((r,n)=>{let i=t(n);try{return i.update(r).digest()}catch(o){throw i.destroy(),o}},t,e)}function pd(t=32){Yt(t,"bytesLength");let e=typeof globalThis=="object"?globalThis.crypto:null;if(typeof e?.getRandomValues!="function")throw new Error("crypto.getRandomValues must be defined");if(t>65536)throw new RangeError(`"bytesLength" expected <= 65536, got ${t}`);return e.getRandomValues(new Uint8Array(t))}var gd=t=>({oid:Uint8Array.from([6,9,96,134,72,1,101,3,4,2,t])});var $i=class{blockLen;outputLen;canXOF=!1;padOffset;isLE;buffer;view;finished=!1;length=0;pos=0;destroyed=!1;constructor(e,s,r,n){Yt(e,"blockLen"),Yt(s,"outputLen"),Yt(r,"padOffset"),ud(n,"isLE"),this.blockLen=e,this.outputLen=s,this.padOffset=r,this.isLE=n,this.buffer=new Uint8Array(e),this.view=ld(this.buffer)}update(e){Hs(this),Ps(e);let{view:s,buffer:r,blockLen:n}=this,i=e.length,o=!1;for(let a=0;a<i;){let c=Math.min(n-this.pos,i-a);if(c===n){if(i-a<2*n&&e.byteLength-a>=n){r.set(i===n?e:e.subarray(a,a+n)),this.process(s,0),r.fill(0),a+=n,o=!0;continue}let f=ld(e);for(;n<=i-a;a+=n)this.process(f,a);o=!0;continue}r.set(a===0&&c===i?e:e.subarray(a,a+c),this.pos),this.pos+=c,a+=c,this.pos===n&&(this.process(s,0),this.pos=0,o=!0)}return this.length+=e.length,o&&this.roundClean(),this}digestInto(e){Hs(this),Gi(e,this),this.finished=!0;let{buffer:s,view:r,blockLen:n,isLE:i}=this,{pos:o}=this;s[o++]=128,s.fill(0,o),this.padOffset>n-o&&(this.process(r,0),s.fill(0)),Oh(r,n-8,this.length*8,i),this.process(r,0),this.roundClean();let a=this.outputLen,c=a/4,f=this.get();if(a%4||c>f.length)throw new Error("invalid outputLen");for(let u=0,l=0;u<c;u++,l+=4){let d=f[u];i?(e[l]=d,e[l+1]=d>>>8,e[l+2]=d>>>16,e[l+3]=d>>>24):(e[l]=d>>>24,e[l+1]=d>>>16,e[l+2]=d>>>8,e[l+3]=d)}}digest(){let{buffer:e,outputLen:s}=this;this.digestInto(e);let r=e.slice(0,s);return this.destroy(),r}_cloneIntoMeta(e){let{buffer:s,length:r,finished:n,destroyed:i,pos:o}=this;return e.destroyed=i,e.finished=n,e.length=r,e.pos=o,o&&e.buffer.set(s),e}clone(){return this._cloneInto()}};function bd(t,e,s){let r=0;for(let n=2,i=0;i<t.length;n++){let o=2;for(;n%o;)o++;if(o===n){let a=e(n)%1*4294967296|0;t[i++]=a,r=(r<<5)-r+a|0}}if(r!==s)throw new Error("invalid SHA2 constants");return t}var yd=bd(new Uint32Array(8),Math.sqrt,-1516613119);var Fh=bd(new Int32Array(64),Math.cbrt,-366505483),Ka=new Int32Array(new ArrayBuffer(64)),xd=!1;function By(t,e,s){t[e]=s>>>24,t[e+1]=s>>>16,t[e+2]=s>>>8,t[e+3]=s}var ky=new Int32Array(8);function Mh(t,e){let s=t[0],r=t[1],n=t[2],i=t[3],o=t[4],a=t[5],c=t[6],f=t[7],u=0,l=0;for(let d=0;d<64;d+=2){let h=d&15,b=e[h];if(d>=16){let w=e[h+1&15],_=e[h+14&15];b=(b+((w>>>7|w<<25)^(w>>>18|w<<14)^w>>>3)|0)+(e[h+9&15]+((_>>>17|_<<15)^(_>>>19|_<<13)^_>>>10)|0)|0,e[h]=b}u=((f+Fh[d]|0)+b|0)+(c^o&(a^c))|0,u=u+((o>>>6|o<<26)^(o>>>11|o<<21)^(o>>>25|o<<7))|0,l=((s>>>2|s<<30)^(s>>>13|s<<19)^(s>>>22|s<<10))+(s&r^n&(s^r))|0,f=c,c=a,a=o,o=i+u|0,i=n,n=r,r=s,s=u+l|0;let g=d+1&15,y=e[g];if(d>=16){let w=e[g+1&15],_=e[g+14&15];y=(y+((w>>>7|w<<25)^(w>>>18|w<<14)^w>>>3)|0)+(e[g+9&15]+((_>>>17|_<<15)^(_>>>19|_<<13)^_>>>10)|0)|0,e[g]=y}u=((f+Fh[d+1]|0)+y|0)+(c^o&(a^c))|0,u=u+((o>>>6|o<<26)^(o>>>11|o<<21)^(o>>>25|o<<7))|0,l=((s>>>2|s<<30)^(s>>>13|s<<19)^(s>>>22|s<<10))+(s&r^n&(s^r))|0,f=c,c=a,a=o,o=i+u|0,i=n,n=r,r=s,s=u+l|0}t[0]=s+t[0]|0,t[1]=r+t[1]|0,t[2]=n+t[2]|0,t[3]=i+t[3]|0,t[4]=o+t[4]|0,t[5]=a+t[5]|0,t[6]=c+t[6]|0,t[7]=f+t[7]|0}function Ty(t,e,s,r,n,i){i.set(s);for(let a=0;;a+=64){let c=Math.min(64,Math.max(0,e-a)),f=0;for(;f+4<=c;f+=4){let h=a+f;n[f>>>2]=t[h]<<24|t[h+1]<<16|t[h+2]<<8|t[h+3]}for(let h=f>>>2;h<16;h++)n[h]=0;let u=0,l=24;for(;f<c;f++,l-=8)u|=t[a+f]<<l;e>=a&&c<64&&(n[f>>>2]=u|128<<l);let d=e-a<56;if(d&&(n[15]=e*8),Mh(i,n),d)break}let o=new Uint8Array(r);for(let a=0;a<r;a+=4)By(o,a,i[a>>>2]);return o}function Sy(t,e,s,r){let n=!xd,i=n?Ka:new Int32Array(16),o=n?ky:new Int32Array(8);n&&(xd=!0);try{return Ty(t,e,s,r,i,o)}finally{for(let a=0;a<16;a++)i[a]=0;for(let a=0;a<8;a++)o[a]=0;n&&(xd=!1)}}function Py(t,e){let s=t.outputLen;return Mi(t,119,(r,n)=>Sy(r,n,e,s))}var wd=class extends $i{S;constructor(e,s){super(64,e,8,!1);let r=new Int32Array(8);r.set(s),this.S=r}get(){return this.S}_cloneInto(e){return(e||=new this.constructor).S.set(this.S),this._cloneIntoMeta(e)}process(e,s){for(let r=0;r<16;r++,s+=4)Ka[r]=e.getInt32(s,!1);Mh(this.S,Ka)}roundClean(){for(let e=0;e<16;e++)Ka[e]=0}destroy(){this.destroyed=!0,this.buffer.fill(0);for(let e=0;e<8;e++)this.S[e]=0}},Ed=class extends wd{constructor(){super(32,yd)}};var Mt=Py(Hi(()=>new Ed,gd(1)),yd);/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */function vs(t,e,s=()=>{}){if(!Array.isArray(t))throw new TypeError(`"${e}" expected array, got type=${typeof t}`);for(let r=0;r<t.length;r++)s(t[r],`${e}[${r}]`);return t}var Re=(t,e,s)=>Ps(t,e,s),Nt=Yt;function $h(t,e=""){if(typeof t!="string"){let s=e&&`"${e}" `;throw new TypeError(s+"expected string, got type="+typeof t)}return t}function sr(t,e="object"){if(t===null||typeof t!="object"||Array.isArray(t)||ArrayBuffer.isView(t)||Object.prototype.toString.call(t)!=="[object Object]")throw new TypeError(e==="object"?"expected valid options object":`"${e}" expected object, got type=${typeof t}`);return t}var Hh=(t,e)=>Object.prototype.hasOwnProperty.call(t,e);function xe(t,e){let s=t;if(Hh(s,e))return t[e];if(e in s){for(let r=Object.getPrototypeOf(s);r!==null;r=Object.getPrototypeOf(r))if(Hh(r,e)){if(r===Object.prototype)return;throw new TypeError(`param "${String(e)}" is invalid: expected own property`)}}}function jn(t,e){if(typeof t!="function")throw new TypeError(`"${e}" is invalid: expected function, got ${typeof t}`);return t}var Vi=Di,ct=(...t)=>Uh(...t),Wn=t=>Fi(t),_r=za,Jr=t=>pd(t),ja=BigInt(0),_d=BigInt(1),Cy=t=>t?`"${t}" `:"";function xt(t,e=""){if(typeof t!="boolean")throw new TypeError(Cy(e)+"expected boolean, got type="+typeof t);return t}function Wa(t){if(typeof t=="bigint"){if(!Zr(t))throw new RangeError("positive bigint expected, got "+t)}else Nt(t);return t}function Zt(t,e=""){if(typeof t!="number"){let s=e&&`"${e}" `;throw new TypeError(s+"expected number, got type="+typeof t)}if(!Number.isSafeInteger(t)){let s=e&&`"${e}" `;throw new RangeError(s+"expected safe integer, got "+t)}}function Vo(t){let e=Wa(t).toString(16);return e.length&1?"0"+e:e}function Vh(t){if(typeof t!="string")throw new TypeError("hex string expected, got "+typeof t);return t===""?ja:BigInt("0x"+t)}function Ls(t){return Vh(Di(t))}function Ad(t){return Vh(Di(zo(Ps(t)).reverse()))}function Xr(t,e){if(Yt(e),e===0)throw new Error("zero output length is invalid");t=Wa(t);let s=e*2,r=t.toString(16);if(r.length>s)throw new RangeError("number is too large");return Fi(r.padStart(s,"0"))}function Id(t,e){return Xr(t,e).reverse()}function zo(t){return Uint8Array.from(Re(t))}function Ya(t){if(typeof t!="string")throw new TypeError("ascii string expected, got "+typeof t);return Uint8Array.from(t,(e,s)=>{let r=e.charCodeAt(0);if(e.length!==1||r>127)throw new RangeError(`string contains non-ASCII character "${t[s]}" with code ${r} at position ${s}`);return r})}function Zr(t){return typeof t=="bigint"&&ja<=t}function Bd(t,e,s){return Zr(t)&&Zr(e)&&Zr(s)&&e<=t&&t<s}function qo(t,e,s,r){if(!Bd(e,s,r))throw new RangeError("expected valid "+t+": "+s+" <= n < "+r+", got "+e)}function xs(t){if(t<ja)throw new Error("expected non-negative bigint, got "+t);return t===ja?0:t.toString(2).length}function zh(t,e){if(typeof t!="bigint")throw new TypeError('"n" expected bigint, got type='+typeof t);return Nt(e,"pos"),t>>BigInt(e)&_d}var Ko=t=>(Nt(t,"n"),(_d<<BigInt(t))-_d);function qh(t,e,s){if(Yt(t,"hashLen"),Yt(e,"qByteLen"),typeof s!="function")throw new TypeError("hmacFn must be a function");let r=y=>new Uint8Array(y),n=Uint8Array.of(),i=Uint8Array.of(0),o=Uint8Array.of(1),a=1e3,c=r(t),f=r(t),u=0,l=()=>{c.fill(1),f.fill(0),u=0},d=(...y)=>s(f,ct(c,...y)),h=(y=n)=>{f=d(i,y),c=d(),y.length!==0&&(f=d(o,y),c=d())},b=()=>{if(u++>=a)throw new Error("drbg: tried max amount of iterations");let y=0,w=[];for(;y<e;){c=d();let _=c.slice();w.push(_),y+=c.length}return ct(...w)};return(y,w)=>{l(),h(y);let _;for(;(_=w(b()))===void 0;)h();return l(),_}}function ft(t,e={},s={},r="object"){sr(t,r),sr(e,"fields"),sr(s,"optFields");function n(o,a,c){let f=r==="object"?`param "${String(o)}"`:`"${r}.${String(o)}"`,u;if(!c&&a==="function")u=t[o];else try{u=xe(t,o)}catch{throw new TypeError(`${f} is invalid: expected own property`)}if(c&&u===void 0)return;let l=typeof u;if(l!==a||u===null)throw new TypeError(`${f} is invalid: expected ${a}, got ${l}`)}let i=(o,a)=>Object.entries(o).forEach(([c,f])=>n(c,f,a));i(e,!1),i(s,!0)}var rr=()=>{throw new Error("not implemented")};/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var dt=BigInt(0),je=BigInt(1),Qr=BigInt(2),Wh=BigInt(3),Ja=BigInt(4),Yh=BigInt(5),vy=BigInt(7),Zh=BigInt(8),Ly=BigInt(9),Jh=BigInt(15),Xh=BigInt(16),Qh=BigInt("0x10000000000000000");function Jt(t,e){if(e<=dt)throw new Error("mod: expected positive modulus, got "+e);let s=t%e;return s>=dt?s:e+s}function e0(t,e,s){if(s<=je)throw new Error("pow: expected modulus > 1, got "+s);if(typeof e!="bigint")throw new TypeError("invalid exponent: expected bigint, got "+typeof e);if(e<dt)throw new Error("invalid exponent, negatives unsupported");if(e===dt)return je;if(e===je)return t;let r=t%s;if(r<dt&&(r+=s),e<Qh){let a=je;for(;e>dt;)e&je&&(a=a*r%s),r=r*r%s,e>>=je;return a}let n=[];for(;e>dt;)n.push(Number(e&Jh)),e>>=Ja;let i=new Array(16);i[0]=je,i[1]=r;for(let a=2;a<16;a++)i[a]=i[a-1]*r%s;let o=i[n[n.length-1]];for(let a=n.length-2;a>=0;a--){o=o*o%s,o=o*o%s,o=o*o%s,o=o*o%s;let c=n[a];c!==0&&(o=o*i[c]%s)}return o}function ws(t,e,s){if(s<=je)throw new Error("pow2: expected modulus > 1, got "+s);if(e<dt)throw new Error("pow2: expected non-negative exponent, got "+e);let r=t;for(;e-- >dt;)r*=r,r%=s;return r}function Kh(t,e){if(t===dt)throw new Error("invert: expected non-zero number");if(e<=je)throw new Error("invert: expected modulus > 1, got "+e);let s=Jt(t,e),r=e,n=dt,i=je;for(;s!==dt;){let a=r/s,c=r-s*a,f=n-i*a;r=s,s=c,n=i,i=f}if(r!==je)throw new Error("invert: does not exist");return Jt(n,e)}function t0(t,e){if(e<=je)throw new Error("invertCt: expected prime modulus > 1, got "+e);let s=Jt(t,e);if(s===dt)throw new Error("invertCt: expected non-zero number");let r=e0(s,e-Qr,e);if(Jt(s*r,e)!==je)throw new Error("invertCt: does not exist");return r}function kd(t,e,s){let r=t;if(!r.eql(r.sqr(e),s))throw new Error("Cannot find square root")}function Td(t,e){if((t&je)===dt)throw new Error(e+": expected odd modulus, got "+t)}function s0(t,e){let s=t,r=(s.ORDER+je)/Ja,n=s.pow(e,r);return kd(s,n,e),n}function Oy(t,e){let s=t,r=(s.ORDER-Yh)/Zh,n=s.mul(e,Qr),i=s.pow(n,r),o=s.mul(e,i),a=s.mul(s.mul(o,Qr),i),c=s.mul(o,s.sub(a,s.ONE));return kd(s,c,e),c}function Ny(t){let e=Os(t),s=r0(t),r=s(e,e.neg(e.ONE)),n=s(e,r),i=s(e,e.neg(r)),o=(t+vy)/Xh;return((a,c)=>{let f=a,u=f.pow(c,o),l=f.mul(u,r),d=f.mul(u,n),h=f.mul(u,i),b=f.eql(f.sqr(l),c),g=f.eql(f.sqr(d),c);u=f.cmov(u,l,b),l=f.cmov(h,d,g);let y=f.eql(f.sqr(l),c),w=f.cmov(u,l,y);return kd(f,w,c),w})}function r0(t){if(t<Wh)throw new Error("sqrt is not defined for small field");Td(t,"tonelliShanks");let e=t-je,s=0;for(;e%Qr===dt;)e/=Qr,s++;let r=Qr,n=Os(t);for(;zi(n,r)===1;)if(r++>1e3)throw new Error("Cannot find square root: probably non-prime P");if(s===1)return s0;let i=n.pow(r,e),o=(e+je)/Qr;return function(c,f){let u=c;if(u.is0(f))return f;if(zi(u,f)!==1)throw new Error("Cannot find square root");let l=s,d=u.mul(u.ONE,i),h=u.pow(f,e),b=u.pow(f,o);for(;!u.eql(h,u.ONE);){if(u.is0(h))throw new Error("Cannot find square root: probably non-prime P");let g=1,y=u.sqr(h);for(;!u.eql(y,u.ONE);)if(g++,y=u.sqr(y),g===l)throw new Error("Cannot find square root");let w=je<<BigInt(l-g-1),_=u.pow(d,w);l=g,d=u.sqr(_),h=u.mul(h,d),b=u.mul(b,_)}return b}}function Ry(t){return Td(t,"Fp.sqrt"),t%Ja===Wh?s0:t%Zh===Yh?Oy:t%Xh===Ly?Ny(t):r0(t)}var Gy=["create","isValid","is0","neg","inv","sqrt","sqr","eql","add","sub","mul","pow","div","addN","subN","mulN","sqrN"];function cs(t){if(sr(t,"field"),typeof t.ORDER!="bigint")throw new TypeError('param "ORDER" is invalid: expected bigint, got '+typeof t.ORDER);Zt(t.BYTES,"BYTES"),Zt(t.BITS,"BITS");for(let e of Gy)jn(t[e],"field."+e);if(t.BYTES<1||t.BITS<1)throw new Error("invalid field: expected BYTES/BITS > 0");if(t.ORDER<=je)throw new Error("invalid field: expected ORDER > 1, got "+t.ORDER);return t}function Xa(t,e,s){cs(t);let r=t;if(typeof s!="bigint")throw new TypeError("invalid exponent: expected bigint, got "+typeof s);if(s<dt)throw new Error("invalid exponent, negatives unsupported");if(s===dt)return r.ONE;if(s===je)return e;if(s<Qh){let a=r.ONE,c=e;for(;s>dt;)s&je&&(a=r.mul(a,c)),c=r.sqr(c),s>>=je;return a}let n=[];for(;s>dt;)n.push(Number(s&Jh)),s>>=Ja;let i=new Array(16);i[0]=r.ONE,i[1]=e;for(let a=2;a<16;a++)i[a]=r.mul(i[a-1],e);let o=i[n[n.length-1]];for(let a=n.length-2;a>=0;a--){o=r.sqr(r.sqr(r.sqr(r.sqr(o))));let c=n[a];c!==0&&(o=r.mul(o,i[c]))}return o}function Ar(t,e,s=!1){cs(t),vs(e,"nums"),xt(s,"passZero");let r=t,n=new Array(e.length).fill(s?r.ZERO:void 0),i=e.reduce((a,c,f)=>r.is0(c)?a:(n[f]=a,r.mul(a,c)),r.ONE),o=r.inv(i);return e.reduceRight((a,c,f)=>r.is0(c)?a:(n[f]=r.mul(a,n[f]),r.mul(a,c)),o),n}function zi(t,e){cs(t);let s=t;Td(s.ORDER,"FpLegendre");let r=(s.ORDER-je)/Qr,n=s.pow(e,r),i=s.eql(n,s.ONE),o=s.eql(n,s.ZERO),a=s.eql(n,s.neg(s.ONE));if(!i&&!o&&!a)throw new Error("invalid Legendre symbol result");return i?1:o?0:-1}function Sd(t,e){return zi(t,e)!==-1}function Uy(t,e){if(e!==void 0&&Nt(e),t<=dt)throw new Error("invalid n length: expected positive n, got "+t);if(e!==void 0&&e<1)throw new Error("invalid n length: expected positive bit length, got "+e);let s=xs(t);if(e!==void 0&&e<s)throw new Error(`invalid n length: expected nBitLength (${e}) >= bitLen(n) (${s})`);let r=e!==void 0?e:s,n=Math.ceil(r/8);return{nBitLength:r,nByteLength:n}}var jh=new WeakMap,Za=class{ORDER;BITS;BYTES;isLE;ZERO=dt;ONE=je;_lengths;_mod;constructor(e,s={}){if(e<=je)throw new Error("invalid field: expected ORDER > 1, got "+e);let r;this.isLE=!1,ft(s,{},{BITS:"number",sqrt:"function",isLE:"boolean",allowedLengths:"object",modFromBytes:"boolean"});let n=xe(s,"BITS"),i=xe(s,"sqrt"),o=xe(s,"isLE"),a=xe(s,"allowedLengths"),c=xe(s,"modFromBytes");typeof n=="number"&&(r=n),typeof i=="function"&&Object.defineProperty(this,"sqrt",{value:i,enumerable:!0}),typeof o=="boolean"&&(this.isLE=o),a&&(this._lengths=Object.freeze(a.slice())),typeof c=="boolean"&&(this._mod=c);let{nBitLength:f,nByteLength:u}=Uy(e,r);if(u>2048)throw new Error("invalid field: expected ORDER of <= 2048 bytes");this.ORDER=e,this.BITS=f,this.BYTES=u,Object.freeze(this)}create(e){return Jt(e,this.ORDER)}isValid(e){if(typeof e!="bigint")throw new TypeError("invalid field element: expected bigint, got "+typeof e);return dt<=e&&e<this.ORDER}is0(e){return e===dt}isValidNot0(e){return!this.is0(e)&&this.isValid(e)}isOdd(e){return(e&je)===je}neg(e){return Jt(-e,this.ORDER)}eql(e,s){return e===s}sqr(e){return Jt(e*e,this.ORDER)}add(e,s){return Jt(e+s,this.ORDER)}sub(e,s){return Jt(e-s,this.ORDER)}mul(e,s){return Jt(e*s,this.ORDER)}pow(e,s){return e0(e,s,this.ORDER)}div(e,s){return Jt(e*Kh(s,this.ORDER),this.ORDER)}sqrN(e){return e*e}addN(e,s){return e+s}subN(e,s){return e-s}mulN(e,s){return e*s}inv(e){return Kh(e,this.ORDER)}sqrt(e){let s=jh.get(this);return s||jh.set(this,s=Ry(this.ORDER)),s(this,e)}toBytes(e){return this.isLE?Id(e,this.BYTES):Xr(e,this.BYTES)}fromBytes(e,s=!1){Re(e),xt(s,"skipValidation");let{_lengths:r,BYTES:n,isLE:i,ORDER:o,_mod:a}=this;if(r){if(e.length<1||!r.includes(e.length)||e.length>n)throw new Error("Field.fromBytes: expected "+r+" bytes, got "+e.length);let f=new Uint8Array(n);f.set(e,i?0:f.length-e.length),e=f}if(e.length!==n)throw new Error("Field.fromBytes: expected "+n+" bytes, got "+e.length);let c=i?Ad(e):Ls(e);if(a&&(c=Jt(c,o)),!s&&!this.isValid(c))throw new Error("invalid field element: outside of range 0..ORDER");return c}invertBatch(e){return Ar(this,e,!0)}cmov(e,s,r){return xt(r,"condition"),r?s:e}};function Os(t,e={}){return Object.freeze(Za.prototype),new Za(t,e)}function n0(t){if(typeof t!="bigint")throw new Error("field order must be bigint");if(t<=je)throw new Error("field order must be greater than 1");let e=xs(t-je);return Math.ceil(e/8)}function qi(t){let e=n0(t);return e+Math.ceil(e/2)}function Ki(t,e,s=!1){Re(t),xt(s,"isLE");let r=t.length,n=n0(e),i=Math.max(qi(e),16);if(r<i||r>1024)throw new Error("expected "+i+"-1024 bytes of input, got "+r);let o=s?Ad(t):Ls(t),a=Jt(o,e-je)+je;return s?Id(a,n):Xr(a,n)}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var vd=BigInt(0),jo=BigInt(1),Fy=BigInt(4),Pd=16,i0=128,My=5,o0=2**31;function en(t){let e=t;if(typeof e!="function")throw new TypeError('"Point" expected constructor, got type='+typeof t);jn(e.fromAffine,"Point.fromAffine"),jn(e.fromBytes,"Point.fromBytes"),jn(e.fromHex,"Point.fromHex"),sr(e.BASE,"Point.BASE"),sr(e.ZERO,"Point.ZERO"),cs(e.Fp),cs(e.Fn)}function c0(t,e){en(t),f0(e,t);let s=Ar(t.Fp,e.map(r=>r.Z));return e.map((r,n)=>t.fromAffine(r.toAffine(s[n])))}function Hy(t,e,s=1){if(Nt(t,"windowSize"),t<s||t>e)throw new RangeError("invalid window size, expected ["+s+".."+e+"], got W="+t)}function $y(t,e){let s=t*(4*e+128);if(s>o0)throw new RangeError("invalid window size: table would need ~"+Math.ceil(s/2**20)+" MiB, max "+o0/2**20+" MiB")}function Ld(t,e){if(t!==void 0){jn(t,"randomBytes");try{let s=t(e);if(!_r(s)||s.length!==e)return}catch{return}return t}}function f0(t,e){vs(t,"points"),t.forEach((s,r)=>{if(!(s instanceof e))throw new Error("invalid point at index "+r)})}function Vy(t,e,s){if(!Array.isArray(t))throw new Error("array of scalars expected");t.forEach((r,n)=>{if(!(s===void 0?e.isValid(r):Zr(r)&&r<s))throw new Error("invalid scalar at index "+n)})}var d0=new WeakMap;function Cd(t){return d0.get(t)||1}function zy(t,e){let s=t.double(),r=[t];for(let n=1;n<e;n++)r.push(r[n-1].add(s));return r}function qy(t,e){let s=2**e,r=s/2,n=BigInt(s-1),i=[];for(;t>vd;){let o=0;t&jo&&(o=Number(t&n),o>=r&&(o-=s),t-=BigInt(o)),i.push(o),t>>=jo}return i}function Ky(t,e,s){let r=2**e,n=r/2,i=BigInt(r-1),o=BigInt(e),a=[];for(let c=0;c<s;c++){let f=Number(t&i);t>>=o,f>n&&(f-=r,t+=jo),a.push(f)}if(t!==vd)throw new Error("invalid wnaf");return a}function jy(t,e,s){let r=0;for(let i of s)r=Math.max(r,i.length);let n=t;for(let i=r-1;i>=0;i--){i!==r-1&&(n=n.double());for(let o=0;o<s.length;o++){let a=s[o][i];if(a){let c=e[o][Math.abs(a)-1>>1];n=n.add(a<0?c.negate():c)}}}return n}var Qa=class{Point;BASE;ZERO;randomBytes;wnafPrecomputes=new WeakMap;baseCanBeBlinded;bits;constructor(e,s){en(e),this.randomBytes=Ld(s,Pd),this.Point=e,this.BASE=e.BASE,this.ZERO=e.ZERO,this.bits=e.Fn.BITS}buildWnafTable(e,s,r){let n=Math.ceil(r/s)+1,i=2**(s-1),o=[],a=e;for(let c=0;c<n;c++){let f=a;for(let u=0;u<i;u++)o.push(f),f=f.add(a);a=o[o.length-1].double()}return{W:s,bits:r,windows:n,comp:o}}wnafCachedCT(e,s){let{W:r,windows:n,comp:i}=e,o=2**(r-1),a=Ky(s,r,n),c=this.ZERO,f=this.BASE;for(let u=0;u<n;u++){let l=a[u],d=u*o,h=Math.abs(l)-1,b=i[d];for(let y=1;y<o;y++)b=y===h?i[d+y]:b;let g=b.negate();l===0?f=f.add(i[d]):c=c.add(l<0?g:b)}return{p:c,f}}getWnafPrecomputes(e,s,r,n){let i=this.wnafPrecomputes.get(s),o=i?.find(a=>a.W===e&&a.bits===r);return o||(o=this.buildWnafTable(s,e,r),typeof n=="function"&&(o={...o,comp:n(o.comp)}),i||(i=[],this.wnafPrecomputes.set(s,i)),i.push(o)),o}assertPoint(e){if(!(e instanceof this.Point))throw new TypeError('"point" expected Point instance, got type='+typeof e)}validateMulInput(e,s){if(this.assertPoint(e),!Bd(s,jo,this.Point.Fn.ORDER))throw new Error("invalid scalar")}runCT(e,s,r,n){let i=Cd(e);return i===1?this.fixedWindowCT(e,s,r):this.wnafCachedCT(this.getWnafPrecomputes(i,e,r,n),s)}mulCT(e,s,r){return this.validateMulInput(e,s),this.runCT(e,s,this.bits,r)}mulCTBlinded(e,s,r){if(this.validateMulInput(e,s),this.randomBytes===void 0)throw new Error("randomBytes is required for scalar blinding");let n=this.Point.Fn.BITS+i0,i=this.randomBytes(Pd);if(!_r(i)||i.length!==Pd)throw new Error("randomBytes returned invalid byte array");i[0]=i[0]&63|128;let o=s+Ls(i)*this.Point.Fn.ORDER;return this.runCT(e,o,n,r)}fixedWindowCT(e,s,r){let n=My,i=1<<n,o=Ko(n),a=new Array(i);a[0]=this.ZERO;for(let u=1;u<i;u++)a[u]=a[u-1].add(e);let c=Math.ceil(r/n),f=this.ZERO;for(let u=c-1;u>=0;u--){if(u!==c-1)for(let h=0;h<n;h++)f=f.double();let l=Number(s>>BigInt(u*n)&o),d=a[0];for(let h=1;h<i;h++)d=h===l?a[h]:d;f=f.add(d)}return{p:f,f}}shouldBlind(e,s){return this.randomBytes===void 0?!1:s===jo?!0:e!==this.BASE?!1:(this.baseCanBeBlinded===void 0&&(this.baseCanBeBlinded=this.mulUnsafe(this.BASE,this.Point.Fn.ORDER).is0()),this.baseCanBeBlinded)}mulSecret(e,s,r,n){return this.shouldBlind(e,r)?this.mulCTBlinded(e,s,n):this.mulCT(e,s,n)}mulUnsafe(e,s,r){if(this.assertPoint(e),!Zr(s))throw new Error("invalid scalar");let n=Cd(e);if(n===1||s>=this.Point.Fn.ORDER)return ec(this.Point,[e],[s],!0);let i=this.getWnafPrecomputes(n,e,this.bits,r);return this.wnafCachedCT(i,s).p}setWindowSize(e,s){this.assertPoint(e),Hy(s,this.bits);let r=Math.ceil((this.bits+i0)/s)+1;$y(r*2**(s-1),this.Point.Fp.BYTES),d0.set(e,s),this.wnafPrecomputes.delete(e)}hasWindowSize(e){return Cd(e)!==1}};function ec(t,e,s,r=!1){if(en(t),f0(e,t),xt(r,"allowOversized"),Vy(s,t.Fn,r?t.Fn.ORDER**Fy:void 0),e.length!==s.length)throw new Error("arrays of points and scalars must have equal length");let n=e.map(o=>zy(o,4)),i=s.map(o=>qy(o,4));return jy(t.ZERO,n,i)}function a0(t,e,s){if(e){if(e.ORDER!==t)throw new Error("Field.ORDER must match order: Fp == p, Fn == n");return cs(e),e}else return Os(t,{isLE:s})}function u0(t,e,s={},r){if(t!=="weierstrass"&&t!=="edwards")throw new Error('expected curve type "weierstrass" or "edwards"');if(r===void 0&&(r=t==="edwards"),!e||typeof e!="object")throw new Error(`expected valid ${t} CURVE object`);ft(s);let n=t==="weierstrass"?"b":"d",i={};for(let c of["p","n","h","Gx","Gy","a",n]){let f=xe(e,c);f!==void 0&&(i[c]=f)}for(let c of["p","n","h"]){let f=i[c];if(!(Zr(f)&&f!==vd))throw new Error(`CURVE.${c} must be positive bigint`)}let o=a0(i.p,xe(s,"Fp"),r),a=a0(i.n,xe(s,"Fn"),r);for(let c of["Gx","Gy","a",n])if(!o.isValid(i[c]))throw new Error(`CURVE.${c} must be valid field element of CURVE.Fp`);return e=Object.freeze({...e,...i}),{CURVE:e,Fp:o,Fn:a}}function l0(t,e){return function(r){let n=t(r);return{secretKey:n,publicKey:e(n)}}}var h0=BigInt(0),nr=BigInt(1),Ir=BigInt(2),m0=BigInt(3),p0=BigInt(4),Wy=Ls;function Yn(t,e){if(Zt(t),Zt(e),e<0||e>4)throw new Error("invalid I2OSP length: "+e);if(t<0||t>2**(8*e)-1)throw new Error("invalid I2OSP input: "+t);let s=Array.from({length:e}).fill(0);for(let r=e-1;r>=0;r--)s[r]=t&255,t>>>=8;return new Uint8Array(s)}function Yy(t,e){let s=new Uint8Array(t.length);for(let r=0;r<t.length;r++)s[r]=t[r]^e[r];return s}function g0(t,e){if(!_r(t)&&typeof t!="string")throw new TypeError("DST must be Uint8Array or ascii string");let s=typeof t=="string"?Ya(t):t;if(s.length===0&&!e)throw new Error("DST must be non-empty");return s}function Zy(t,e,s,r,n=!1){if(Re(t),Nt(s,"lenInBytes"),xt(n,"allowEmptyDST"),typeof r!="function")throw new Error("expand_message_xmd: expected hash function");Zt(r.outputLen,"hash.outputLen"),Zt(r.blockLen,"hash.blockLen"),e=g0(e,n),e.length>255&&(e=r(ct(Ya("H2C-OVERSIZE-DST-"),e)));let{outputLen:i,blockLen:o}=r,a=Math.ceil(s/i);if(s>65535||a>255)throw new RangeError("expand_message_xmd: invalid lenInBytes");let c=ct(e,Yn(e.length,1)),f=new Uint8Array(o),u=Yn(s,2),l=new Array(a),d=r(ct(f,t,u,Yn(0,1),c));l[0]=r(ct(d,Yn(1,1),c));for(let b=1;b<a;b++){let g=[Yy(d,l[b-1]),Yn(b+1,1),c];l[b]=r(ct(...g))}return ct(...l).slice(0,s)}function Jy(t,e,s,r,n,i=!1){if(Re(t),Nt(s,"lenInBytes"),Nt(r,"k"),xt(i,"allowEmptyDST"),typeof n!="function")throw new Error("expand_message_xof: expected XOF function");if(typeof n.create!="function")throw new Error("expand_message_xof: expected XOF create");if(e=g0(e,i),s>65535)throw new RangeError("expand_message_xof: invalid lenInBytes");if(e.length>255){let o=Math.ceil(2*r/8);e=n.create({dkLen:o}).update(Ya("H2C-OVERSIZE-DST-")).update(e).digest()}if(e.length>255)throw new Error("expand_message_xof: invalid DST");return n.create({dkLen:s}).update(t).update(Yn(s,2)).update(e).update(Yn(e.length,1)).digest()}function Od(t,e,s){ft(s,{p:"bigint",m:"number",k:"number",hash:"function"},{allowEmptyDST:"boolean"});let r=s,n=xe(r,"p"),i=xe(r,"k"),o=xe(r,"m"),a=xe(r,"hash"),c=xe(r,"expand"),f=xe(r,"DST"),u=xe(r,"allowEmptyDST");if(Zt(a.outputLen,"valid hash"),Re(t),Nt(e,"count"),Nt(o,"m"),Nt(i,"k"),n<=BigInt(1))throw new Error("hash_to_field: expected valid field characteristic");if(e<1)throw new RangeError("hash_to_field: expected count >= 1");if(o<1)throw new RangeError("hash_to_field: expected m >= 1");let l=n.toString(2).length,d=Math.ceil((l+i)/8),h=e*o*d,b;if(c==="xmd")b=Zy(t,f,h,a,u);else if(c==="xof")b=Jy(t,f,h,i,a,u);else if(c==="_internal_pass")b=t;else throw new Error('expand must be "xmd" or "xof"');let g=new Array(e);for(let y=0;y<e;y++){let w=new Array(o);for(let _=0;_<o;_++){let R=d*(_+y*o),x=b.subarray(R,R+d);w[_]=Jt(Wy(x),n)}g[y]=w}return g}function Nd(t,e){cs(t),vs(e,"map");let s=e.map((r,n)=>{if(vs(r,"map["+n+"]"),r.length<1)throw new Error("isogenyMap: expected non-empty coefficients");return Array.from(r).reverse()});return(r,n)=>{let[i,o,a,c]=s.map(d=>d.reduce((h,b)=>t.add(t.mul(h,r),b))),f=t.is0(o)||t.is0(c),[u,l]=Ar(t,[o,c],!0);return r=t.mul(i,u),n=t.mul(n,t.mul(a,l)),f?{x:t.ZERO,y:t.ZERO}:{x:r,y:n}}}var Xy="HashToScalar-";function Qy(t,e){if(e===void 0)return t;sr(e,"options");let s=xe(e,"DST");return s===void 0?t:s}function e1(t){return t===void 0?void 0:xe(t,"allowEmptyDST")}function Rd(t,e,s){if(typeof e!="function")throw new Error("mapToCurve() must be defined");ft(s,{},{allowEmptyDST:"boolean"});let r=f=>_r(f)?zo(f):f,n=f=>Object.freeze({...f,DST:r(xe(f,"DST")),...xe(f,"encodeDST")===void 0?{}:{encodeDST:r(xe(f,"encodeDST"))}}),i=n(s),o=(f,u)=>{let l=Qy(f,u),d=e1(u);return{DST:l,...d!==void 0&&{allowEmptyDST:d}}};function a(f){return t.fromAffine(e(f))}function c(f){let u=f.clearCofactor();return u.equals(t.ZERO)?t.ZERO:(u.assertValidity(),u)}return Object.freeze({get defaults(){return n(i)},Point:t,hashToCurve(f,u){let l={...i,...o(i.DST,u)},d=Od(f,2,l),h=a(d[0]),b=a(d[1]);return c(h.add(b))},encodeToCurve(f,u){let l=xe(i,"encodeDST"),d={...i,...o(l===void 0?i.DST:l,u)},h=Od(f,1,d),b=a(h[0]);return c(b)},mapToCurve(f){let u=i.m;if(u===1){if(typeof f!="bigint")throw new Error("expected bigint (m=1)");return c(a([f]))}if(!Array.isArray(f))throw new Error("expected array of bigints");if(f.length!==u)throw new Error(`expected array of ${u} bigints`);for(let l of f)if(typeof l!="bigint")throw new Error("expected array of bigints");return c(a(f))},hashToScalar(f,u){let l=t.Fn.ORDER,d={...i,...o(Xy,u),p:l,m:1};return Od(f,1,d)[0][0]}})}function t1(t,e){let s=cs(t),r=s.ORDER,n=h0;for(let g=r-nr;g%Ir===h0;g/=Ir)n+=nr;let i=n,o=Ir<<i-nr-nr,a=o*Ir,c=(r-nr)/a,f=(c-nr)/Ir,u=a-nr,l=o,d=s.pow(e,c),h=s.pow(e,(c+nr)/Ir),b=(g,y)=>{let w=d,_=s.pow(y,u),R=s.sqr(_);R=s.mul(R,y);let x=s.mul(g,R);x=s.pow(x,f),x=s.mul(x,_),_=s.mul(x,y),R=s.mul(x,g);let S=s.mul(R,_);x=s.pow(S,l);let P=s.eql(x,s.ONE);_=s.mul(R,h),x=s.mul(S,w),R=s.cmov(_,R,P),S=s.cmov(x,S,P);for(let H=i;H>nr;H--){let T=H-Ir;T=Ir<<T-nr;let U=s.pow(S,T),O=s.eql(U,s.ONE);_=s.mul(R,w),w=s.mul(w,w),U=s.mul(S,w),R=s.cmov(_,R,O),S=s.cmov(U,S,O)}return{isValid:!s.is0(y)&&(P||s.is0(g)),value:R}};if(s.ORDER%p0===m0){let g=(s.ORDER-m0)/p0,y=s.sqrt(s.neg(e));b=(w,_)=>{let R=s.sqr(_),x=s.mul(w,_);R=s.mul(R,x);let S=s.pow(R,g);S=s.mul(S,x);let P=s.mul(S,y),H=s.mul(s.sqr(S),_),T=s.eql(H,w),U=s.cmov(P,S,T);return{isValid:!s.is0(_)&&T,value:U}}}return b}function Gd(t,e){let s=cs(t);ft(e,{},{},"opts");let r=xe(e,"A"),n=xe(e,"B"),i=xe(e,"Z");if(!s.isValidNot0(r)||!s.isValidNot0(n)||!s.isValid(i))throw new Error("mapToCurveSimpleSWU: invalid opts");if(s.eql(i,s.neg(s.ONE))||Sd(s,i))throw new Error("mapToCurveSimpleSWU: invalid opts");let o=s._invCT;if(o!==void 0&&typeof o!="function")throw new TypeError("mapToCurveSimpleSWU: invalid field _invCT");let a=s.mul(n,s.inv(s.mul(i,r))),c=s.add(s.add(s.mul(s.sqr(a),a),s.mul(r,a)),n);if(!Sd(s,c))throw new Error("mapToCurveSimpleSWU: invalid opts");let f=t1(s,i);if(!s.isOdd)throw new Error("Field does not have .isOdd()");return u=>{let l,d,h,b,g,y,w,_;l=s.sqr(u),l=s.mul(l,i),d=s.sqr(l),d=s.add(d,l),h=s.add(d,s.ONE),h=s.mul(h,n),b=s.cmov(i,s.neg(d),!s.eql(d,s.ZERO)),b=s.mul(b,r),d=s.sqr(h),y=s.sqr(b),g=s.mul(y,r),d=s.add(d,g),d=s.mul(d,h),y=s.mul(y,b),g=s.mul(y,n),d=s.add(d,g),w=s.mul(l,h);let{isValid:R,value:x}=f(d,y);_=s.mul(l,u),_=s.mul(_,x),w=s.cmov(w,h,R),_=s.cmov(_,x,R);let S=s.isOdd(u)===s.isOdd(_);_=s.cmov(s.neg(_),_,S);let P=o?o.call(s,b):s.pow(b,s.ORDER-Ir);return w=s.mul(w,P),{x:w,y:_}}}var tc=class{oHash;iHash;blockLen;outputLen;canXOF=!1;finished=!1;destroyed=!1;constructor(e,s){if(qa(e),Ps(s,void 0,"key"),this.iHash=e.create(),typeof this.iHash.update!="function")throw new Error("expected Hash instance");this.blockLen=this.iHash.blockLen,this.outputLen=this.iHash.outputLen;let r=this.blockLen,n=new Uint8Array(r),i,o;try{if(s.length>r){let a=e.create();try{i=new Uint8Array(Ho(a.outputLen)),a.update(s).digestInto(i)}finally{a.destroy()}}n.set(i??s);for(let a=0;a<n.length;a++)n[a]^=54;this.iHash.update(n),this.oHash=o=e.create();for(let a=0;a<n.length;a++)n[a]^=106;o.update(n)}catch(a){throw this.iHash.destroy(),o?.destroy(),a}finally{Ui(n),i&&Ui(i)}}update(e){return Hs(this),this.iHash.update(e),this}digestInto(e){Hs(this),Gi(e,this),this.finished=!0;let s=e.subarray(0,this.outputLen);this.iHash.digestInto(s),this.oHash.update(s),this.oHash.digestInto(s),this.destroy()}digest(){return Hs(this),md(this)}_cloneInto(e){let s=e;e||=Object.create(Object.getPrototypeOf(this),{});let{oHash:r,iHash:n,finished:i,destroyed:o,blockLen:a,outputLen:c,canXOF:f}=this;return e=e,e.finished=i,e.destroyed=o,e.blockLen=a,e.outputLen=c,e.canXOF=f,e.oHash=r._cloneInto(s?.oHash),e.iHash=n._cloneInto(s?.iHash),e}clone(){return this._cloneInto()}destroy(){this.destroyed=!0,this.oHash.destroy(),this.iHash.destroy()}},b0=(()=>{let t=((e,s,r)=>Dh(new tc(e,s),r));return t.create=(e,s)=>new tc(e,s),t})();/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var s1=BigInt(0),Ud=class extends Error{constructor(e=""){super(e)}},Br={Err:Ud,_tlv:{encode:(t,e)=>{let{Err:s}=Br;if(Zt(t,"tag"),t<0||t>255)throw new s("tlv.encode: wrong tag");if($h(e,"data"),e.length&1)throw new s("tlv.encode: unpadded data");let r=e.length/2,n=Vo(r);if(n.length/2&128)throw new s("tlv.encode: long form length too big");let i=r>127?Vo(n.length/2|128):"";return Vo(t)+i+n+e},decode(t,e){let{Err:s}=Br;e=Re(e,void 0,"DER data");let r=0;if(t<0||t>255)throw new s("tlv.decode: wrong tag");if(e.length<2||e[r++]!==t)throw new s("tlv.decode: wrong tlv");let n=e[r++],i=!!(n&128),o=0;if(!i)o=n;else{let c=n&127;if(!c)throw new s("tlv.decode(long): indefinite length not supported");if(c>4)throw new s("tlv.decode(long): byte length is too big");let f=e.subarray(r,r+c);if(f.length!==c)throw new s("tlv.decode: length bytes not complete");if(f[0]===0)throw new s("tlv.decode(long): zero leftmost byte");for(let u of f)o=o<<8|u;if(r+=c,o<128)throw new s("tlv.decode(long): not minimal encoding")}let a=e.subarray(r,r+o);if(a.length!==o)throw new s("tlv.decode: wrong value length");return{v:a,l:e.subarray(r+o)}}},_int:{encode(t){let{Err:e}=Br;if(Wa(t),t<s1)throw new e("integer: negative integers are not allowed");let s=Vo(t);if(Number.parseInt(s[0],16)&8&&(s="00"+s),s.length&1)throw new e("unexpected DER parsing assertion: unpadded hex");return s},decode(t){let{Err:e}=Br;if(t.length<1)throw new e("invalid signature integer: empty");if(t[0]&128)throw new e("invalid signature integer: negative");if(t.length>1&&t[0]===0&&!(t[1]&128))throw new e("invalid signature integer: unnecessary leading zero");return Ls(t)}},toSig(t,e){let{Err:s,_int:r,_tlv:n}=Br;if(e!==void 0&&(Nt(e,"maxScalarBytes"),e<1))throw new s("invalid signature: maxScalarBytes must be positive");let i=Re(t,void 0,"signature"),{v:o,l:a}=n.decode(48,i);if(a.length)throw new s("invalid signature: left bytes after parsing");let{v:c,l:f}=n.decode(2,o),{v:u,l}=n.decode(2,f);if(l.length)throw new s("invalid signature: left bytes after parsing");if(e!==void 0&&(c.length>e||u.length>e))throw new s("invalid signature: integer too large");return{r:r.decode(c),s:r.decode(u)}},hexFromSig(t){let{_tlv:e,_int:s}=Br;ft(t,{r:"bigint",s:"bigint"},{},"sig");let r=e.encode(2,s.encode(t.r)),n=e.encode(2,s.encode(t.s)),i=r+n;return e.encode(48,i)}},sc=(Object.freeze(Br._tlv),Object.freeze(Br._int),Object.freeze(Br));/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var y0=(t,e)=>(t+(t>=0?e:-e)/x0)/e;function r1(t,e,s){qo("scalar",t,kr,s);let[[r,n],[i,o]]=e,a=y0(o*t,s),c=y0(-n*t,s),f=t-a*r-c*i,u=-a*n-c*o,l=f<kr,d=u<kr;l&&(f=-f),d&&(u=-u);let h=Ko(Math.ceil(xs(s)/2))+Zn;if(f<kr||f>=h||u<kr||u>=h)throw new Error("splitScalar (endomorphism): failed for k");return{k1neg:l,k1:f,k2neg:d,k2:u}}function Fd(t){if(typeof t!="string")throw new TypeError("Signature format must be a string, got type="+typeof t);if(!["compact","recovered","der"].includes(t))throw new RangeError('Signature format must be "compact", "recovered", or "der"');return t}function Dd(t,e){ft(t);let s={};for(let r of Object.keys(e)){let n=xe(t,r);s[r]=n===void 0?e[r]:n}return xt(s.lowS,"lowS"),xt(s.prehash,"prehash"),s.format!==void 0&&Fd(s.format),s}var kr=BigInt(0),Zn=BigInt(1),x0=BigInt(2),rc=BigInt(3),n1=BigInt(4);function ir(t,e={}){let s=u0("weierstrass",t,e),r=s.Fp,n=s.Fn,i=s.CURVE,{h:o,n:a}=i;ft(e,{},{allowInfinityPoint:"boolean",clearCofactor:"function",isTorsionFree:"function",fromBytes:"function",toBytes:"function",endo:"object",randomBytes:"function"});let c=xe(e,"endo"),f=xe(e,"allowInfinityPoint"),u=xe(e,"clearCofactor"),l=xe(e,"isTorsionFree"),d=xe(e,"fromBytes"),h=xe(e,"toBytes"),b=xe(e,"randomBytes")??Jr,g;if(c){let C=xe(c,"beta"),k=xe(c,"basises");if(!r.is0(i.a)||typeof C!="bigint"||!Array.isArray(k))throw new Error('invalid endo: expected "beta": bigint and "basises": array');g={beta:C,basises:k.map(N=>[...N])}}let y=E0(r,n);function w(){if(!r.isOdd)throw new Error("compression is not supported: Field does not have .isOdd()")}function _(C,k,N){if(k.is0()){if(!f)throw new RangeError("bad point: ZERO");return Uint8Array.of(0)}let{x:V,y:J}=k.toAffine(),X=r.toBytes(V);if(xt(N,"isCompressed"),N){w();let te=!r.isOdd(J);return ct(w0(te),X)}else return ct(Uint8Array.of(4),X,r.toBytes(J))}function R(C){Re(C,void 0,"Point");let{publicKey:k,publicKeyUncompressed:N}=y,V=C.length,J=C[0],X=C.subarray(1);if(f&&V===1&&J===0)return{x:r.ZERO,y:r.ZERO};if(V===k&&(J===2||J===3)){let te=r.fromBytes(X);if(!r.isValid(te))throw new RangeError("bad point: is not on curve, wrong x");let ae=O(te),ne;try{ne=r.sqrt(ae)}catch(oe){let ke=oe instanceof Error?": "+oe.message:"";throw new RangeError("bad point: is not on curve, sqrt error"+ke)}if(r.is0(ne))throw new RangeError("bad point: y=0");w();let Te=r.isOdd(ne);return(J&1)===1!==Te&&(ne=r.neg(ne)),{x:te,y:ne}}else if(V===N&&J===4){let te=r.BYTES,ae=r.fromBytes(X.subarray(0,te)),ne=r.fromBytes(X.subarray(te,te*2));if(!L(ae,ne))throw new RangeError("bad point: is not on curve");if(r.is0(ne))throw new RangeError("bad point: y=0");return{x:ae,y:ne}}else throw new RangeError(`bad point: got length ${V}, expected compressed=${k} or uncompressed=${N}`)}let x=h===void 0?_:h,S=d===void 0?R:d,P=r.mul(i.b,rc),H=r.is0(i.a)?C=>r.ZERO:C=>r.mul(i.a,C),T=r.eql(i.a,r.neg(r.mul(r.ONE,rc))),U=i.b;function O(C){let k=r.sqr(C),N=r.mul(k,C);return r.add(r.add(N,r.mul(C,i.a)),i.b)}function L(C,k){let N=r.sqr(k),V=O(C);return r.eql(N,V)}if(!L(i.Gx,i.Gy))throw new Error("bad curve params: generator point");let F=r.mul(r.pow(i.a,rc),n1),pe=r.mul(r.sqr(i.b),BigInt(27));if(r.is0(r.add(F,pe)))throw new Error("bad curve params: a or b");function Ee(C,k,N=!1){if(!r.isValid(k)||N&&r.is0(k))throw new RangeError(`bad point coordinate ${C}`);return typeof k=="object"&&k!==null?r.create(k):k}function A(C){if(!(C instanceof K))throw new Error("Weierstrass Point expected")}function B(C){if(!g||!g.basises)throw new Error("no endo");return r1(C,g.basises,n.ORDER)}function q(C,k,N,V){if(!n.isValid(V))throw new RangeError("invalid scalar: out of range");if(g){let{k1neg:J,k1:X,k2neg:te,k2:ae}=B(V),ne=new K(r.mul(N.X,g.beta),N.Y,N.Z);C.push(J?N.negate():N,te?ne.negate():ne),k.push(X,ae)}else C.push(N),k.push(V)}let Z=new WeakSet;class K{static BASE=new K(i.Gx,i.Gy,r.ONE);static ZERO=new K(r.ZERO,r.ONE,r.ZERO);static Fp=r;static Fn=n;X;Y;Z;constructor(k,N,V){this.X=Ee("x",k),this.Y=Ee("y",N,!0),this.Z=Ee("z",V),Object.freeze(this)}static CURVE(){return i}static fromAffine(k){let{x:N,y:V}=k||{};if(!k||!r.isValid(N)||!r.isValid(V))throw new Error("invalid affine point");if(k instanceof K)throw new Error("projective point not allowed");return r.is0(N)&&r.is0(V)?K.ZERO:new K(N,V,r.ONE)}static fromBytes(k){let N=K.fromAffine(S(Re(k,void 0,"point")));return N.assertValidity(),N}static fromHex(k){return K.fromBytes(Wn(k))}get x(){return this.toAffine().x}get y(){return this.toAffine().y}precompute(k=6,N=!0){return xt(N,"isLazy"),ee.setWindowSize(this,k),N||this.multiply(rc),this}assertValidity(){let k=this;if(k.is0()){if(f&&r.is0(k.X)&&r.is0(k.Z))return;throw new RangeError("bad point: ZERO")}if(Z.has(k))return;let{X:N,Y:V,Z:J}=k,X=r.sqr(J),te=r.mul(r.sqr(V),J),ae=r.mul(r.sqr(N),N),ne=r.add(r.add(ae,H(r.mul(N,X))),r.mul(i.b,r.mul(X,J)));if(!r.eql(te,ne))throw new RangeError("bad point: equation left != right");if(!k.isTorsionFree())throw new RangeError("bad point: not in prime-order subgroup");Z.add(k)}hasEvenY(){let{y:k}=this.toAffine();if(!r.isOdd)throw new Error("Field doesn't support isOdd");return!r.isOdd(k)}equals(k){A(k);let{X:N,Y:V,Z:J}=this,{X,Y:te,Z:ae}=k,ne=r.eql(r.mul(N,ae),r.mul(X,J)),Te=r.eql(r.mul(V,ae),r.mul(te,J));return ne&&Te}negate(){return new K(this.X,r.neg(this.Y),this.Z)}double(){let{X:k,Y:N,Z:V}=this;if(T){let oe=r.sqr(k),ke=r.sqr(N),Ce=r.sqr(V),Oe=r.mul(k,N);Oe=r.addN(Oe,Oe);let ye=r.mul(k,V);ye=r.addN(ye,ye);let Le=r.mul(U,Ce);Le=r.subN(Le,ye);let Ue=r.addN(Le,Le);return Le=r.addN(Ue,Le),Ue=r.subN(ke,Le),Le=r.addN(ke,Le),Le=r.mul(Ue,Le),Ue=r.mul(Ue,Oe),Oe=r.addN(Ce,Ce),Ce=r.addN(Ce,Oe),ye=r.mul(U,ye),ye=r.subN(ye,Ce),ye=r.subN(ye,oe),Oe=r.addN(ye,ye),ye=r.addN(ye,Oe),Oe=r.addN(oe,oe),oe=r.addN(Oe,oe),oe=r.subN(oe,Ce),oe=r.mul(oe,ye),Le=r.add(Le,oe),oe=r.mul(N,V),oe=r.addN(oe,oe),ye=r.mul(oe,ye),Ue=r.sub(Ue,ye),ye=r.mul(oe,ke),ye=r.add(ye,ye),ye=r.add(ye,ye),new K(Ue,Le,ye)}let J=r.ZERO,X=r.ZERO,te=r.ZERO,ae=r.mul(k,k),ne=r.mul(N,N),Te=r.mul(V,V),W=r.mul(k,N);return W=r.add(W,W),te=r.mul(k,V),te=r.add(te,te),J=H(te),X=r.mul(P,Te),X=r.add(J,X),J=r.sub(ne,X),X=r.add(ne,X),X=r.mul(J,X),J=r.mul(W,J),te=r.mul(P,te),Te=H(Te),W=r.sub(ae,Te),W=H(W),W=r.add(W,te),te=r.add(ae,ae),ae=r.add(te,ae),ae=r.add(ae,Te),ae=r.mul(ae,W),X=r.add(X,ae),Te=r.mul(N,V),Te=r.add(Te,Te),ae=r.mul(Te,W),J=r.sub(J,ae),te=r.mul(Te,ne),te=r.add(te,te),te=r.add(te,te),new K(J,X,te)}add(k){A(k);let{X:N,Y:V,Z:J}=this,{X,Y:te,Z:ae}=k;if(T){let Ue=r.mul(N,X),st=r.mul(V,te),pt=r.mul(J,ae),Ot=r.addN(N,V),yt=r.addN(X,te);Ot=r.mul(Ot,yt),yt=r.addN(Ue,st),Ot=r.subN(Ot,yt),yt=r.addN(V,J);let qe=r.addN(te,ae);yt=r.mul(yt,qe),qe=r.addN(st,pt),yt=r.subN(yt,qe),qe=r.addN(N,J);let Ke=r.addN(X,ae);qe=r.mul(qe,Ke),Ke=r.addN(Ue,pt),Ke=r.subN(qe,Ke);let as=r.mul(U,pt);return qe=r.subN(Ke,as),as=r.addN(qe,qe),qe=r.addN(qe,as),as=r.subN(st,qe),qe=r.addN(st,qe),Ke=r.mul(U,Ke),st=r.addN(pt,pt),pt=r.addN(st,pt),Ke=r.subN(Ke,pt),Ke=r.subN(Ke,Ue),st=r.addN(Ke,Ke),Ke=r.addN(st,Ke),st=r.addN(Ue,Ue),Ue=r.addN(st,Ue),Ue=r.subN(Ue,pt),st=r.mul(yt,Ke),pt=r.mul(Ue,Ke),Ke=r.mul(qe,as),Ke=r.add(Ke,pt),qe=r.mul(Ot,qe),qe=r.sub(qe,st),as=r.mul(yt,as),st=r.mul(Ot,Ue),as=r.add(as,st),new K(qe,Ke,as)}let ne=r.ZERO,Te=r.ZERO,W=r.ZERO,oe=r.mul(N,X),ke=r.mul(V,te),Ce=r.mul(J,ae),Oe=r.add(N,V),ye=r.add(X,te);Oe=r.mul(Oe,ye),ye=r.add(oe,ke),Oe=r.sub(Oe,ye),ye=r.add(N,J);let Le=r.add(X,ae);return ye=r.mul(ye,Le),Le=r.add(oe,Ce),ye=r.sub(ye,Le),Le=r.add(V,J),ne=r.add(te,ae),Le=r.mul(Le,ne),ne=r.add(ke,Ce),Le=r.sub(Le,ne),W=H(ye),ne=r.mul(P,Ce),W=r.add(ne,W),ne=r.sub(ke,W),W=r.add(ke,W),Te=r.mul(ne,W),ke=r.add(oe,oe),ke=r.add(ke,oe),Ce=H(Ce),ye=r.mul(P,ye),ke=r.add(ke,Ce),Ce=r.sub(oe,Ce),Ce=H(Ce),ye=r.add(ye,Ce),oe=r.mul(ke,ye),Te=r.add(Te,oe),oe=r.mul(Le,ye),ne=r.mul(Oe,ne),ne=r.sub(ne,oe),oe=r.mul(Oe,ke),W=r.mul(Le,W),W=r.add(W,oe),new K(ne,Te,W)}subtract(k){return A(k),this.add(k.negate())}is0(){return this.equals(K.ZERO)}multiply(k){if(!n.isValidNot0(k))throw new RangeError("invalid scalar: out of range");let{p:N,f:V}=ee.mulSecret(this,k,o,D);return D([N,V])[0]}multiplyUnsafe(k){let N=this,V=k;if(!n.isValid(V))throw new RangeError("invalid scalar: out of range");if(V===kr||N.is0())return K.ZERO;if(V===Zn)return N;if(ee.hasWindowSize(this))return ee.mulUnsafe(N,V,D);let J=[],X=[];return q(J,X,N,V),ec(K,J,X)}mulAddUnsafe(k,N,V){A(N);let J=[],X=[];return q(J,X,this,k),q(J,X,N,V),ec(K,J,X)}toAffine(k){let N=this,V=k;if(V!=null&&!r.isValid(V))throw new RangeError('"invertedZ" expected valid field element');let{X:J,Y:X,Z:te}=N;if(r.eql(te,r.ONE))return{x:J,y:X};let ae=N.is0();V==null&&(V=ae?r.ONE:r.inv(te));let ne=r.mul(J,V),Te=r.mul(X,V),W=r.mul(te,V);if(ae)return{x:r.ZERO,y:r.ZERO};if(!r.eql(W,r.ONE))throw new Error("invZ was invalid");return{x:ne,y:Te}}isTorsionFree(){return o===Zn?!0:l?l(K,this):ee.mulUnsafe(this,a).is0()}clearCofactor(){return o===Zn?this:u?u(K,this):o<n.ORDER?this.multiplyUnsafe(o):ee.mulUnsafe(this,o,D)}isSmallOrder(){return o===Zn?this.is0():this.clearCofactor().is0()}toBytes(k=!0){return xt(k,"isCompressed"),this.assertValidity(),x(K,this,k)}toHex(k=!0){return Vi(this.toBytes(k))}toString(){return`<Point ${this.is0()?"ZERO":this.toHex()}>`}}let D=C=>c0(K,C),ee=new Qa(K,b);return ee.bits>=6&&K.BASE.precompute(6),Object.freeze(K.prototype),Object.freeze(K),K}function w0(t){return Uint8Array.of(t?2:3)}function E0(t,e){return{secretKey:e.BYTES,publicKey:1+t.BYTES,publicKeyUncompressed:1+2*t.BYTES,publicKeyHasPrefix:!0,signature:2*e.BYTES}}function i1(t,e={}){en(t),ft(e,{},{randomBytes:"function"});let{Fn:s}=t,r=xe(e,"randomBytes")??Jr,n=Object.assign(E0(t.Fp,s),{seed:Math.max(qi(s.ORDER),16)});function i(h){try{let b=s.fromBytes(h);return s.isValidNot0(b)}catch{return!1}}function o(h,b){let{publicKey:g,publicKeyUncompressed:y}=n;b!==void 0&&xt(b,"isCompressed");try{let w=h.length;return b===!0&&w!==g||b===!1&&w!==y?!1:!t.fromBytes(h).is0()}catch{return!1}}function a(h){return h=h===void 0?r(n.seed):h,Ki(Re(h,n.seed,"seed"),s.ORDER)}function c(h,b=!0){return t.BASE.multiply(s.fromBytes(h)).toBytes(b)}function f(h){let{secretKey:b,publicKey:g,publicKeyUncompressed:y}=n,w=s._lengths;if(!_r(h))return;let _=Re(h,void 0,"key").length,R=_===g||_===y,x=_===b||!!w?.includes(_);if(!(R&&x))return R}function u(h,b,g=!0){if(f(h)===!0)throw new Error("first arg must be private key");if(f(b)===!1)throw new Error("second arg must be public key");let y=s.fromBytes(h),w=t.fromBytes(b);if(w.is0())throw new Error("invalid public key: point at infinity");return w.multiply(y).toBytes(g)}let l={isValidSecretKey:i,isValidPublicKey:o,randomSecretKey:a},d=l0(a,c);return Object.freeze(l),Object.freeze(n),Object.freeze({getPublicKey:c,getSharedSecret:u,keygen:d,Point:t,utils:l,lengths:n})}function nc(t,e,s={}){en(t);let r=e;qa(r),ft(s,{},{hmac:"function",lowS:"boolean",randomBytes:"function",bits2int:"function",bits2int_modN:"function"});let n=Object.create(null);for(let C of["hmac","lowS","randomBytes","bits2int","bits2int_modN"]){let k=xe(s,C);k!==void 0&&(n[C]=k)}let i=n.randomBytes===void 0?Jr:n.randomBytes,o=n.hmac===void 0?(C,k)=>b0(r,C,k):n.hmac,{Fp:a,Fn:c}=t,{ORDER:f,BITS:u}=c,l=qi(f),d=Ld(i,l),{keygen:h,getPublicKey:b,getSharedSecret:g,utils:y,lengths:w}=i1(t,n),_={prehash:!0,lowS:typeof n.lowS=="boolean"?n.lowS:!0,format:"compact",extraEntropy:!1},R=f*x0+Zn<a.ORDER;function x(C){let k=f>>Zn;return C>k}function S(C,k){if(!c.isValidNot0(k))throw new Error(`invalid signature ${C}: out of range 1..Point.Fn.ORDER`);return k}function P(){if(!a.isOdd)throw new Error("Field doesn't support isOdd")}function H(C,k,N){return P(),(C===N?0:2)|Number(a.isOdd(k))}function T(){if(R)throw new Error('"recovered" sig type is not supported for cofactor >2 curves')}function U(C,k){Fd(k);let N=w.signature,V=k==="compact"?N:k==="recovered"?N+1:void 0;return Re(C,V)}class O{r;s;recovery;constructor(k,N,V){if(this.r=S("r",k),this.s=S("s",N),V!=null){if(T(),![0,1,2,3].includes(V))throw new Error("invalid recovery id");this.recovery=V}Object.freeze(this)}static fromBytes(k,N=_.format){U(k,N);let V;if(N==="der"){if(k.length>2*c.BYTES+16)throw new sc.Err("invalid signature: DER signature too long");let{r:ae,s:ne}=sc.toSig(Re(k),c.BYTES+1);return new O(ae,ne)}N==="recovered"&&(V=k[0],N="compact",k=k.subarray(1));let J=w.signature/2,X=k.subarray(0,J),te=k.subarray(J,J*2);return new O(c.fromBytes(X),c.fromBytes(te),V)}static fromHex(k,N){return this.fromBytes(Wn(k),N)}assertRecovery(){let{recovery:k}=this;if(k==null)throw new Error("invalid recovery id: must be present");return k}addRecoveryBit(k){return new O(this.r,this.s,k)}recoverPublicKey(k){let{r:N,s:V}=this,J=this.assertRecovery(),X=J===2||J===3?N+f:N;if(!a.isValid(X))throw new Error("invalid recovery id: sig.r+curve.n != R.x");let te=a.toBytes(X),ae=t.fromBytes(ct(w0((J&1)===0),te)),ne=c.inv(X),Te=F(Re(k,void 0,"msgHash")),W=c.create(-Te*ne),oe=c.create(V*ne),ke=t.BASE.mulAddUnsafe(W,ae,oe);if(ke.is0())throw new Error("invalid recovery: point at infinify");return ke.assertValidity(),ke}hasHighS(){return x(this.s)}toBytes(k=_.format){if(Fd(k),k==="der")return Wn(sc.hexFromSig(this));let{r:N,s:V}=this,J=c.toBytes(N),X=c.toBytes(V);return k==="recovered"?(T(),ct(Uint8Array.of(this.assertRecovery()),J,X)):ct(J,X)}toHex(k){return Vi(this.toBytes(k))}}Object.freeze(O.prototype),Object.freeze(O);let L=n.bits2int===void 0?function(k){if(k.length>8192)throw new Error("input is too large");let N=Ls(k),V=k.length*8-u;return V>0?N>>BigInt(V):N}:n.bits2int,F=n.bits2int_modN===void 0?function(k){return c.create(L(k))}:n.bits2int_modN,pe=Ko(u);function Ee(C){return qo("num < 2^"+u,C,kr,pe),c.toBytes(C)}function A(C,k){return Re(C,void 0,"message"),k?Re(r(C),void 0,"prehashed message"):C}function B(C,k,N){let{lowS:V,prehash:J,extraEntropy:X,format:te}=Dd(N,_);C=A(C,J);let ae=F(C),ne=c.fromBytes(k);if(!c.isValidNot0(ne))throw new Error("invalid private key");let Te=[Ee(ne),Ee(ae)];if(X!==!1){let Ce=X===!0?i(w.secretKey):X;Te.push(Re(Ce,void 0,"extraEntropy"))}let W=ct(...Te),oe=ae;function ke(Ce){let Oe=L(Ce);if(!c.isValidNot0(Oe))return;let ye=t.BASE.multiply(Oe).toAffine(),Le=c.create(ye.x);if(Le===kr)return;let Ue;if(d!==void 0){let Ot=Ls(Ki(d(l),f)),yt=c.inv(c.mul(Ot,Oe)),qe=c.mul(Ot,oe),Ke=c.mul(Ot,ne);Ue=c.create(yt*c.create(qe+Ke*Le))}else{let Ot=t0(Oe,f);Ue=c.create(Ot*c.create(oe+Le*ne))}if(Ue===kr)return;let st=H(ye.x,ye.y,Le),pt=Ue;return V&&x(Ue)&&(pt=c.neg(Ue),st^=1),new O(Le,pt,R?void 0:st)}return{seed:W,k2sig:ke,format:te}}function q(C,k,N={}){let{seed:V,k2sig:J,format:X}=B(C,k,N);return qh(r.outputLen,c.BYTES,o)(V,J).toBytes(X)}let Z;function K(){if(Z!==void 0)return Z;let C=[],k=[[t.BASE,!0],[t.BASE,!1],[t.ZERO,!0]];for(let[N,V]of k)try{let J=N.toBytes(V).length;C.includes(J)||C.push(J)}catch{}return Z=C}function D(C,k,N,V={}){let{lowS:J,prehash:X,format:te}=Dd(V,_);N=Re(N,void 0,"publicKey");let ae=K();if(!ae.includes(N.length))throw new RangeError(`"publicKey" expected Uint8Array of length ${ae.join(" or ")}, got length=${N.length}`);if(k=A(k,X),!_r(C)){let ne=C instanceof O?", use sig.toBytes()":"";throw new TypeError("verify expects Uint8Array signature"+ne)}U(C,te);try{let ne=O.fromBytes(C,te),Te=t.fromBytes(N);if(Te.is0()||J&&ne.hasHighS())return!1;let{r:W,s:oe}=ne,ke=F(k),Ce=c.inv(oe),Oe=c.create(ke*Ce),ye=c.create(W*Ce),Le=t.BASE.mulAddUnsafe(Oe,Te,ye);if(Le.is0())return!1;let Ue=Le.toAffine();return!(c.create(Ue.x)!==W||te==="recovered"&&ne.recovery!==H(Ue.x,Ue.y,W))}catch{return!1}}function ee(C,k,N={}){let{prehash:V}=Dd(N,_);return k=A(k,V),O.fromBytes(C,"recovered").recoverPublicKey(k).toBytes()}return Object.freeze({keygen:h,getPublicKey:b,getSharedSecret:g,utils:y,lengths:w,Point:t,sign:q,verify:D,recoverPublicKey:ee,Signature:O,hash:r})}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var Hd={p:BigInt("0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2f"),n:BigInt("0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141"),h:BigInt(1),a:BigInt(0),b:BigInt(7),Gx:BigInt("0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"),Gy:BigInt("0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8")},o1={beta:BigInt("0x7ae96a2b657c07106e64479eac3434e99cf0497512f58995c1396c28719501ee"),basises:[[BigInt("0x3086d221a7d46bcde86c90e49284eb15"),-BigInt("0xe4437ed6010e88286f547fa90abfe4c3")],[BigInt("0x114ca50f7a8e2f3f657c1108d9d44cfd8"),BigInt("0x3086d221a7d46bcde86c90e49284eb15")]]};var _0=BigInt(2);function a1(t){let e=Hd.p,s=BigInt(3),r=BigInt(6),n=BigInt(11),i=BigInt(22),o=BigInt(23),a=BigInt(44),c=BigInt(88),f=t*t*t%e,u=f*f*t%e,l=ws(u,s,e)*u%e,d=ws(l,s,e)*u%e,h=ws(d,_0,e)*f%e,b=ws(h,n,e)*h%e,g=ws(b,i,e)*b%e,y=ws(g,a,e)*g%e,w=ws(y,c,e)*y%e,_=ws(w,a,e)*g%e,R=ws(_,s,e)*u%e,x=ws(R,o,e)*b%e,S=ws(x,r,e)*f%e,P=ws(S,_0,e);if(!Md.eql(Md.sqr(P),t))throw new Error("Cannot find square root");return P}var Md=Os(Hd.p,{sqrt:a1}),c1=ir(Hd,{Fp:Md,endo:o1}),Ns=nc(c1,Mt);var A0="ETHEREUMJS_DEFAULT_ERROR_CODE",ic=class extends Error{constructor(e,s,r){super(s??e.code),this.type=e,r!==void 0&&(this.stack=r)}getMetadata(){return this.type}toObject(){return{type:this.getMetadata(),message:this.message??"",stack:this.stack??"",className:this.constructor.name}}};function p(t,e){return new ic({code:A0},t,e)}function I0(t){if(t[0]===0)throw p("invalid RLP: extra zeros");return u1(d1(t))}function B0(t,e){if(t<56)return Uint8Array.from([t+e]);let s=zd(t),r=s.length/2,n=zd(e+55+r);return Uint8Array.from(Vd(n+s))}function ji(t,e,s){if(s>t.length)throw p("invalid RLP (safeSlice): end slice of Uint8Array out-of-bounds");return t.slice(e,s)}function $d(t){let e,s,r,n,i,o=[],a=t[0];if(a<=127)return{data:t.slice(0,1),remainder:t.subarray(1)};if(a<=183){if(e=a-127,a===128?r=Uint8Array.from([]):r=ji(t,1,e),e===2&&r[0]<128)throw p("invalid RLP encoding: invalid prefix, single byte < 0x80 are not prefixed");return{data:r,remainder:t.subarray(e)}}else if(a<=191){if(s=a-182,t.length-1<s)throw p("invalid RLP: not enough bytes for string length");if(e=I0(ji(t,1,s)),e<=55)throw p("invalid RLP: expected string length to be greater than 55");return r=ji(t,s,e+s),{data:r,remainder:t.subarray(e+s)}}else if(a<=247){for(e=a-191,n=ji(t,1,e);n.length;)i=$d(n),o.push(i.data),n=i.remainder;return{data:o,remainder:t.subarray(e)}}else{if(s=a-246,e=I0(ji(t,1,s)),e<56)throw p("invalid RLP: encoded list too short");let c=s+e;if(c>t.length)throw p("invalid RLP: total length is larger than the data");for(n=ji(t,s,c);n.length;)i=$d(n),o.push(i.data),n=i.remainder;return{data:o,remainder:t.subarray(c)}}}var f1=Array.from({length:256},(t,e)=>e.toString(16).padStart(2,"0"));function d1(t){let e="";for(let s=0;s<t.length;s++)e+=f1[t[s]];return e}function u1(t){let e=Number.parseInt(t,16);if(Number.isNaN(e))throw p("Invalid byte sequence");return e}var Tr={_0:48,_9:57,_A:65,_F:70,_a:97,_f:102};function k0(t){if(t>=Tr._0&&t<=Tr._9)return t-Tr._0;if(t>=Tr._A&&t<=Tr._F)return t-(Tr._A-10);if(t>=Tr._a&&t<=Tr._f)return t-(Tr._a-10)}function Vd(t){if(typeof t!="string")throw p("hex string expected, got "+typeof t);t.slice(0,2)==="0x"&&(t=t.slice(2));let e=t.length,s=e/2;if(e%2)throw p("padded hex string expected, got unpadded hex of length "+e);let r=new Uint8Array(s);for(let n=0,i=0;n<s;n++,i+=2){let o=k0(t.charCodeAt(i)),a=k0(t.charCodeAt(i+1));if(o===void 0||a===void 0){let c=t[i]+t[i+1];throw p('hex string expected, got non-hex character "'+c+'" at index '+i)}r[n]=o*16+a}return r}function T0(...t){if(t.length===1)return t[0];let e=t.reduce((r,n)=>r+n.length,0),s=new Uint8Array(e);for(let r=0,n=0;r<t.length;r++){let i=t[r];s.set(i,n),n+=i.length}return s}function l1(t){return new TextEncoder().encode(t)}function zd(t){if(t<0)throw p("Invalid integer as argument, must be unsigned!");let e=t.toString(16);return e.length%2?`0${e}`:e}function h1(t){return t.length%2?`0${t}`:t}function S0(t){return t.length>=2&&t[0]==="0"&&t[1]==="x"}function m1(t){return typeof t!="string"?t:S0(t)?t.slice(2):t}function P0(t){if(t instanceof Uint8Array)return t;if(typeof t=="string")return S0(t)?Vd(h1(m1(t))):l1(t);if(typeof t=="number"||typeof t=="bigint")return t?Vd(zd(t)):Uint8Array.from([]);if(t==null)return Uint8Array.from([]);throw p("toBytes: received unsupported type "+typeof t)}function C0(t){if(Array.isArray(t)){let s=[],r=0;for(let n=0;n<t.length;n++){let i=C0(t[n]);s.push(i),r+=i.length}return T0(B0(r,192),...s)}let e=P0(t);return e.length===1&&e[0]<128?e:T0(B0(e.length,128),e)}function p1(t,e=!1){if(typeof t>"u"||t===null||t.length===0)return Uint8Array.from([]);let s=P0(t),r=$d(s);if(e)return{data:r.data,remainder:r.remainder.slice()};if(r.remainder.length!==0)throw p("invalid RLP: remainder must be zero");return r.data}var fe={encode:C0,decode:p1};function Es(t,e){return!(typeof t!="string"||!t.match(/^0x[0-9A-Fa-f]*$/)||typeof e<"u"&&e>0&&t.length!==2+2*e)}var Sr=t=>{if(typeof t!="string")throw p(`[stripHexPrefix] input must be type 'string', received ${typeof t}`);return Es(t)?t.slice(2):t};function $s(t){let e=t;if(typeof e!="string")throw p(`[padToEven] value must be type 'string', received ${typeof e}`);return e.length%2&&(e=`0${e}`),e}var fs=function(t){if(!(t instanceof Uint8Array)){let e=`This method only supports Uint8Array but input was: ${t}`;throw p(e)}};var v0=function(t){if(typeof t!="string"){let e=`This method only supports strings but input was: ${t}`;throw p(e)}};var L0=BigInt(0),Ae=Di,se=t=>{if(!t.startsWith("0x"))throw p("input string must be 0x prefixed");return Fi($s(Sr(t)))},wt=t=>{if(t.startsWith("0x"))throw p("input string cannot be 0x prefixed");return Fi($s(t))},I=t=>`0x${Ae(t)}`,qd=[];for(let t=0;t<=256*256-1;t++)qd[t]=BigInt(t);var G=(t,e=!1)=>{fs(t),e&&(t=t.slice().reverse());let s=I(t);return s==="0x"?L0:s.length===4?qd[t[0]]:s.length===6?qd[t[0]*256+t[1]]:BigInt(s)},or=t=>{let e=Number(G(t));if(!Number.isSafeInteger(e))throw p("Number exceeds 53 bits");return e},Wo=t=>{if(!Number.isSafeInteger(t)||t<0)throw p(`Received an invalid integer type: ${t}`);return`0x${t.toString(16)}`},ds=t=>{let e=Wo(t);return se(e)},ce=(t,e=!1)=>{let s=se(`0x${$s(t.toString(16))}`);return e?s.reverse():s},O0=(t,e,s,r)=>{if(t.length>e){if(!r)throw p(`Input length ${t.length} exceeds target length ${e}. Use allowTruncate option to truncate.`);return s?t.subarray(0,e):t.subarray(-e)}return t.length<e?s?new Uint8Array([...t,...new Uint8Array(e-t.length)]):new Uint8Array([...new Uint8Array(e-t.length),...t]):t},Q=(t,e,s={})=>(fs(t),O0(t,e,!1,s.allowTruncate??!1)),ut=(t,e,s={})=>(fs(t),O0(t,e,!0,s.allowTruncate??!1)),b1=t=>{let e=t[0];for(;t.length>0&&e.toString()==="0";)t=t.slice(1),e=t[0];return t},rt=t=>(fs(t),b1(t));var he=t=>{if(t==null)return new Uint8Array;if(Array.isArray(t)||t instanceof Uint8Array)return Uint8Array.from(t);if(typeof t=="string"){if(!Es(t))throw p(`Cannot convert string to Uint8Array. toBytes only supports 0x-prefixed hex strings and this string was given: ${t}`);return se(t)}if(typeof t=="number")return ds(t);if(typeof t=="bigint"){if(t<L0)throw p(`Cannot convert negative bigint to Uint8Array. Given: ${t}`);let e=t.toString(16);return e.length%2&&(e="0"+e),wt(e)}if(t.toBytes!==void 0)return t.toBytes();throw p("invalid type")};var Xt=(t,e=50)=>{let s=t instanceof Uint8Array?I(t):t,r=s.slice(0,2)==="0x"?e+2:e;return s.length<=r?s:s.slice(0,r)+"\u2026"},Jn=t=>{for(let[e,s]of Object.entries(t))if(s!==void 0&&s.length>0&&s[0]===0)throw p(`${e} cannot have leading zeroes, received: ${I(s)}`)},we=t=>`0x${t.toString(16)}`,Xn=(...t)=>t.reduce((e,s)=>s>e?s:e);var ie=t=>rt(ce(t)),tn=(t,e=!0)=>{let s=ce(t);if(e&&s.length>20)throw Error(`Invalid address bytes length=${s.length} strict=${e}`);return Q(s,20,{allowTruncate:!e})},Qn=t=>rt(ds(t));var ge=(...t)=>{if(t.length===1)return t[0];let e=t.reduce((r,n)=>r+n.length,0),s=new Uint8Array(e);for(let r=0,n=0;r<t.length;r++){let i=t[r];s.set(i,n),n+=i.length}return s};function N0(t,e=!1){let s=new ArrayBuffer(4);return new DataView(s).setUint32(0,t,e),new Uint8Array(s)}function oc(t){if(!(t instanceof Uint8Array))throw new TypeError(`bytesToUtf8 expected Uint8Array, got ${typeof t}`);return new TextDecoder().decode(t)}function Y(t,e){if(t.length!==e.length)return!1;for(let s=0;s<t.length;s++)if(t[s]!==e[s])return!1;return!0}function ei(t){return G(se(Es(t)?t:`0x${t}`))}var Pr=BigInt("0xffffffffffffffff"),kt=BigInt("0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"),ac=BigInt("115792089237316195423570985008687907853269984665640564039457584007913129639935"),R0=Ns.Point.CURVE().n,Yo=R0/BigInt(2),Zo=BigInt("0x10000000000000000000000000000000000000000000000000000000000000000"),G0="0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470",Ht=se(G0),y1="0x1dcc4de8dec75d7aab85b567b6ccd41ad312451b948a7413f0a142fd40d49347",ti=se(y1),U0="0x56e81f171bcc55a6ff8345e692c0f86e5b48e01b996cadc001622fb5e363b421",Rt=se(U0),D0=Mt(new Uint8Array),F0=Uint8Array.from([128]);var M0="0000000000000000000000000000000000000003",Cr="0xfffffffffffffffffffffffffffffffffffffffe",H0=se(Cr),x1=10485760,w1=2097152,q3=x1-w1,E1=BigInt(-1),m=BigInt(0),le=BigInt(1),lt=BigInt(2),$0=BigInt(3),Wi=BigInt(7),Vs=BigInt(8),Yi=BigInt(27),V0=BigInt(28),vr=BigInt(31),nt=BigInt(32),sn=BigInt(64),K3=BigInt(128),cc=BigInt(255),Zi=BigInt(256),Jo=BigInt(96),j3=BigInt(100),fc=BigInt(160),z0=BigInt(224),q0=BigInt(7922816251426434e13),K0=BigInt(1461501637330903e33),j0=BigInt(2695994666715064e52),W3=lt**Zi;var Kd=BigInt(10**9),X3=BigInt(10**18);var dc=(()=>{let t=new Int32Array(48);for(let e=0,s=1;e<24;e++)for(let r=0;r<7;r++)s=(s<<1^(s>>7)*113)&255,s&2&&(r===0?t[e]^=1:t[e+24]^=1<<(1<<r-1)-1);return t})(),Y0=new Int32Array(50),j=(t,e)=>t<<e|t>>>32-e;function Wd(t,e){let s=Y0,r,n,i,o,a,c,f,u,l,d,h,b,g,y,w,_,R,x,S,P,H,T,U,O,L,F;n=t[0]^t[10]^t[20]^t[30]^t[40],i=t[1]^t[11]^t[21]^t[31]^t[41],o=t[2]^t[12]^t[22]^t[32]^t[42],a=t[3]^t[13]^t[23]^t[33]^t[43],c=t[4]^t[14]^t[24]^t[34]^t[44],f=t[5]^t[15]^t[25]^t[35]^t[45],u=t[6]^t[16]^t[26]^t[36]^t[46],l=t[7]^t[17]^t[27]^t[37]^t[47],d=t[8]^t[18]^t[28]^t[38]^t[48],h=t[9]^t[19]^t[29]^t[39]^t[49];let pe=24-e;for(let Ee=pe&-2;Ee<24;Ee++){if(Ee<pe)s.set(t);else{let A=t,B=s;b=j(a,1)^d,g=o^h,y=j(f,1)^n,w=c^i,_=j(l,1)^o,R=u^a,x=j(h,1)^c,S=d^f,P=j(i,1)^u,H=n^l,T=A[0]^b,U=j(A[12]^y,22),O=j(A[25]^R,22),L=j(A[37]^S,11),F=j(A[48]^P,7),r=T^U&O^dc[Ee],B[0]=r,n=r,r=U^~O&L,B[2]=r,o=r,r=~O^(L|F),B[4]=r,c=r,r=L^F&T,B[6]=r,u=r,r=F^(T|U),B[8]=r,d=r,T=j(A[6]^x,14),U=j(A[18]^P,10),O=j(A[21]^g,2),L=j(A[33]^w,23),F=j(A[45]^R,31),r=T^U&O,B[10]=r,n^=r,r=U^(O|L),B[12]=r,o^=r,r=O^(~L|F),B[14]=r,c^=r,r=L^F&T,B[16]=r,u^=r,r=F^(T|U),B[18]=r,d^=r,T=j(A[3]^w,1),U=j(A[14]^_,3),O=j(A[27]^S,13),L=j(A[38]^P,4),F=j(A[40]^b,9),r=T^U&O,B[20]=r,n^=r,r=U^(O|L),B[22]=r,o^=r,r=O^L&F,B[24]=r,c^=r,r=L^(F|~T),B[26]=r,u^=r,r=F^(T|U),B[28]=r,d^=r,T=j(A[9]^H,14),U=j(A[10]^b,18),O=j(A[22]^y,5),L=j(A[35]^R,8),F=j(A[46]^x,28),r=T^(U|O),B[30]=r,n^=r,r=U^O&~L,B[32]=r,o^=r,r=O^L&F,B[34]=r,c^=r,r=L^(F|T),B[36]=r,u^=r,r=F^T&U,B[38]=r,d^=r,T=j(A[4]^_,31),U=j(A[17]^S,28),O=j(A[29]^H,20),L=j(A[31]^g,21),F=j(A[42]^y,1),r=T^U&O,B[40]=r,n^=r,r=U^(O|~L),B[42]=r,o^=r,r=O^(L|F),B[44]=r,c^=r,r=L^F&T,B[46]=r,u^=r,r=F^(T|U),B[48]=r,d^=r,T=A[1]^g,U=j(A[13]^w,22),O=j(A[24]^_,21),L=j(A[36]^x,10),F=j(A[49]^H,7),r=T^U&O^dc[Ee+24],B[1]=r,i=r,r=U^~O&L,B[3]=r,a=r,r=~O^(L|F),B[5]=r,f=r,r=L^F&T,B[7]=r,l=r,r=F^(T|U),B[9]=r,h=r,T=j(A[7]^S,14),U=j(A[19]^H,10),O=j(A[20]^b,1),L=j(A[32]^y,22),F=j(A[44]^_,30),r=T^U&O,B[11]=r,i^=r,r=U^(O|L),B[13]=r,a^=r,r=O^(~L|F),B[15]=r,f^=r,r=L^F&T,B[17]=r,l^=r,r=F^(T|U),B[19]=r,h^=r,T=A[2]^y,U=j(A[15]^R,3),O=j(A[26]^x,12),L=j(A[39]^H,4),F=j(A[41]^g,9),r=T^U&O,B[21]=r,i^=r,r=U^(O|L),B[23]=r,a^=r,r=O^L&F,B[25]=r,f^=r,r=L^(F|~T),B[27]=r,l^=r,r=F^(T|U),B[29]=r,h^=r,T=j(A[8]^P,13),U=j(A[11]^g,18),O=j(A[23]^w,5),L=j(A[34]^_,7),F=j(A[47]^S,28),r=T^(U|O),B[31]=r,i^=r,r=U^O&~L,B[33]=r,a^=r,r=O^L&F,B[35]=r,f^=r,r=L^(F|T),B[37]=r,l^=r,r=F^T&U,B[39]=r,h^=r,T=j(A[5]^R,31),U=j(A[16]^x,27),O=j(A[28]^P,19),L=j(A[30]^b,20),F=j(A[43]^w,1),r=T^U&O,B[41]=r,i^=r,r=U^(O|~L),B[43]=r,a^=r,r=O^(L|F),B[45]=r,f^=r,r=L^F&T,B[47]=r,l^=r,r=F^(T|U),B[49]=r,h^=r}Ee++;{let A=s,B=t;b=j(a,1)^d,g=o^h,y=j(f,1)^n,w=c^i,_=j(l,1)^o,R=u^a,x=j(h,1)^c,S=d^f,P=j(i,1)^u,H=n^l,T=A[0]^b,U=j(A[12]^y,22),O=j(A[25]^R,22),L=j(A[37]^S,11),F=j(A[48]^P,7),r=T^U&O^dc[Ee],B[0]=r,n=r,r=U^~O&L,B[2]=r,o=r,r=~O^(L|F),B[4]=r,c=r,r=L^F&T,B[6]=r,u=r,r=F^(T|U),B[8]=r,d=r,T=j(A[6]^x,14),U=j(A[18]^P,10),O=j(A[21]^g,2),L=j(A[33]^w,23),F=j(A[45]^R,31),r=T^U&O,B[10]=r,n^=r,r=U^(O|L),B[12]=r,o^=r,r=O^(~L|F),B[14]=r,c^=r,r=L^F&T,B[16]=r,u^=r,r=F^(T|U),B[18]=r,d^=r,T=j(A[3]^w,1),U=j(A[14]^_,3),O=j(A[27]^S,13),L=j(A[38]^P,4),F=j(A[40]^b,9),r=T^U&O,B[20]=r,n^=r,r=U^(O|L),B[22]=r,o^=r,r=O^L&F,B[24]=r,c^=r,r=L^(F|~T),B[26]=r,u^=r,r=F^(T|U),B[28]=r,d^=r,T=j(A[9]^H,14),U=j(A[10]^b,18),O=j(A[22]^y,5),L=j(A[35]^R,8),F=j(A[46]^x,28),r=T^(U|O),B[30]=r,n^=r,r=U^O&~L,B[32]=r,o^=r,r=O^L&F,B[34]=r,c^=r,r=L^(F|T),B[36]=r,u^=r,r=F^T&U,B[38]=r,d^=r,T=j(A[4]^_,31),U=j(A[17]^S,28),O=j(A[29]^H,20),L=j(A[31]^g,21),F=j(A[42]^y,1),r=T^U&O,B[40]=r,n^=r,r=U^(O|~L),B[42]=r,o^=r,r=O^(L|F),B[44]=r,c^=r,r=L^F&T,B[46]=r,u^=r,r=F^(T|U),B[48]=r,d^=r,T=A[1]^g,U=j(A[13]^w,22),O=j(A[24]^_,21),L=j(A[36]^x,10),F=j(A[49]^H,7),r=T^U&O^dc[Ee+24],B[1]=r,i=r,r=U^~O&L,B[3]=r,a=r,r=~O^(L|F),B[5]=r,f=r,r=L^F&T,B[7]=r,l=r,r=F^(T|U),B[9]=r,h=r,T=j(A[7]^S,14),U=j(A[19]^H,10),O=j(A[20]^b,1),L=j(A[32]^y,22),F=j(A[44]^_,30),r=T^U&O,B[11]=r,i^=r,r=U^(O|L),B[13]=r,a^=r,r=O^(~L|F),B[15]=r,f^=r,r=L^F&T,B[17]=r,l^=r,r=F^(T|U),B[19]=r,h^=r,T=A[2]^y,U=j(A[15]^R,3),O=j(A[26]^x,12),L=j(A[39]^H,4),F=j(A[41]^g,9),r=T^U&O,B[21]=r,i^=r,r=U^(O|L),B[23]=r,a^=r,r=O^L&F,B[25]=r,f^=r,r=L^(F|~T),B[27]=r,l^=r,r=F^(T|U),B[29]=r,h^=r,T=j(A[8]^P,13),U=j(A[11]^g,18),O=j(A[23]^w,5),L=j(A[34]^_,7),F=j(A[47]^S,28),r=T^(U|O),B[31]=r,i^=r,r=U^O&~L,B[33]=r,a^=r,r=O^L&F,B[35]=r,f^=r,r=L^(F|T),B[37]=r,l^=r,r=F^T&U,B[39]=r,h^=r,T=j(A[5]^R,31),U=j(A[16]^x,27),O=j(A[28]^P,19),L=j(A[30]^b,20),F=j(A[43]^w,1),r=T^U&O,B[41]=r,i^=r,r=U^(O|~L),B[43]=r,a^=r,r=O^(L|F),B[45]=r,f^=r,r=L^F&T,B[47]=r,l^=r,r=F^(T|U),B[49]=r,h^=r}}}function uc(t){let e=(t^t>>>1)&572662306;return t^=e^e<<1,e=(t^t>>>2)&202116108,t^=e^e<<2,e=(t^t>>>4)&15728880,t^=e^e<<4,e=(t^t>>>8)&65280,t^e^e<<8}function W0(t){let e=(t^t>>>8)&65280;return t^=e^e<<8,e=(t^t>>>4)&15728880,t^=e^e<<4,e=(t^t>>>2)&202116108,t^=e^e<<2,e=(t^t>>>1)&572662306,t^e^e<<1}function Yd(t,e){for(let s=0;s<e;s+=2){let r=uc(t[s]),n=uc(t[s+1]);t[s]=r&65535|n<<16,t[s+1]=r>>>16|n&4294901760}}function Zd(t,e){for(let s=0;s<e;s+=2){let r=t[s],n=t[s+1];t[s]=W0(r&65535|n<<16),t[s+1]=W0(r>>>16|n&4294901760)}}function Ji(t){t[2]=~t[2],t[3]=~t[3],t[14]=~t[14],t[15]=~t[15],t[16]=~t[16],t[17]=~t[17],t[28]=~t[28],t[29]=~t[29],t[34]=~t[34],t[35]=~t[35],t[44]=~t[44],t[45]=~t[45]}function Jd(){for(let t=0;t<50;t++)Y0[t]=0}function _1(t,e){Yd(t,50),Ji(t),Wd(t,e),Ji(t),Zd(t,50),Jd()}function A1(t,e,s,r,n,i){Yd(t,50),Ji(t);for(let o=0;o<r;o++,s+=n){for(let a=0;a<n;a+=2){let c=uc(e[s+a]),f=uc(e[s+a+1]);t[a]^=c&65535|f<<16,t[a+1]^=c>>>16|f&4294901760}Wd(t,i)}Ji(t),Zd(t,50),Jd()}var rA=Uint8Array.prototype.set;function I1(t,e,s,r,n,i,o,a){for(let l=0;l<e;l++)i[l]=t[l];i[e]^=s;let c=(e>>>3)+1<<1,f=e>=r-8;f&&(i[r-1]^=128),$o(o),Yd(a,c),f||(a[(r>>>2)-1]=-2147483648),Ji(a),Wd(a,24),Ji(a),Zd(a,n+7>>>3<<1),$o(o),Jd();let u=new Uint8Array(n);for(let l=0;l<n;l++)u[l]=i[l];return u}var jd=class t{state;pos=0;posOut=0;finished=!1;state32;stateI32;destroyed=!1;blockLen;suffix;outputLen;canXOF=!1;constructor(e,s,r){this.blockLen=e,this.suffix=s,this.outputLen=r;let n=new ArrayBuffer(200);this.state=new Uint8Array(n),this.state32=new Uint32Array(n),this.stateI32=new Int32Array(n)}clone(){return this._cloneInto()}keccak(){let{state32:e}=this;$o(e),_1(this.stateI32,24),$o(e),this.posOut=0,this.pos=0}update(e){Hs(this),Ps(e);let{blockLen:s,state:r,stateI32:n}=this,i=e.length,o=s>>>2,a=e.byteOffset%4===0&&i>=s?Rh(e):void 0;for(let c=0;c<i;){if(a!==void 0&&this.pos===0&&c%4===0&&i-c>=s){let u=Math.floor((i-c)/s);if(hd&&u>=2){A1(n,a,c/4,u,o,24),c+=u*s,this.posOut=0;continue}for(let l=0,d=c/4;l<o;l++)n[l]^=a[d+l];c+=s,this.keccak();continue}let f=Math.min(s-this.pos,i-c);for(let u=0;u<f;u++)r[this.pos++]^=e[c++];this.pos===s&&this.keccak()}return this}digestInto(e){Hs(this),Gi(e,this),this.finished=!0;let{state:s,suffix:r,pos:n,blockLen:i,outputLen:o}=this;s[n]^=r,s[i-1]^=128,this.keccak();for(let a=0;a<o;a++)e[a]=s[a];this.destroy()}digest(){Hs(this);let e=new Uint8Array(this.outputLen);return this.digestInto(e),e}destroy(){this.destroyed=!0,this.state.fill(0)}_cloneInto(e){let{blockLen:s,suffix:r,outputLen:n}=this;return e||=new t(s,r,n),e.blockLen=s,e.state32.set(this.state32),e.pos=this.pos,e.posOut=this.posOut,e.finished=this.finished,e.suffix=r,e.outputLen=n,e.destroyed=this.destroyed,e}},B1=(t,e,s,r)=>{let n=Hi(()=>new jd(e,t,s),r),i=new ArrayBuffer(200),o=new Uint8Array(i),a=new Uint32Array(i),c=new Int32Array(i),f=!1,u=(l,d)=>{let h=!f,b=h?i:new ArrayBuffer(200),g=h?o:new Uint8Array(b),y=h?a:new Uint32Array(b),w=h?c:new Int32Array(b);h&&(f=!0);try{return I1(l,d,t,e,s,g,y,w)}finally{for(let _=0;_<50;_++)w[_]=0;h&&(f=!1)}};return Mi(n,e-1,u)};var Me=B1(1,136,32);var Ne=class{get version(){if(this._version!==null)return this._version;throw Error(`version=${this._version} not loaded`)}set version(e){this._version=e}get nonce(){if(this._nonce!==null)return this._nonce;throw Error(`nonce=${this._nonce} not loaded`)}set nonce(e){this._nonce=e}get balance(){if(this._balance!==null)return this._balance;throw Error(`balance=${this._balance} not loaded`)}set balance(e){this._balance=e}get storageRoot(){if(this._storageRoot!==null)return this._storageRoot;throw Error(`storageRoot=${this._storageRoot} not loaded`)}set storageRoot(e){this._storageRoot=e}get codeHash(){if(this._codeHash!==null)return this._codeHash;throw Error(`codeHash=${this._codeHash} not loaded`)}set codeHash(e){this._codeHash=e}get codeSize(){if(this._codeSize!==null)return this._codeSize;throw Error(`codeSize=${this._codeSize} not loaded`)}set codeSize(e){this._codeSize=e}constructor(e=m,s=m,r=Rt,n=Ht,i=0,o=0){this._nonce=null,this._balance=null,this._storageRoot=null,this._codeHash=null,this._codeSize=null,this._version=null,this._nonce=e,this._balance=s,this._storageRoot=r,this._codeHash=n,i===null&&n!==null&&!this.isContract()&&(i=0),this._codeSize=i,this._version=o,this._validate()}_validate(){if(this._nonce!==null&&this._nonce<m)throw p("nonce must be greater than zero");if(this._balance!==null&&this._balance<m)throw p("balance must be greater than zero");if(this._storageRoot!==null&&this._storageRoot.length!==32)throw p("storageRoot must have a length of 32");if(this._codeHash!==null&&this._codeHash.length!==32)throw p("codeHash must have a length of 32");if(this._codeSize!==null&&this._codeSize<m)throw p("codeSize must be greater than zero")}raw(){return[ie(this.nonce),ie(this.balance),this.storageRoot,this.codeHash]}serialize(){return fe.encode(this.raw())}serializeWithPartialInfo(){let e=[],s=Qn(0),r=Qn(1);return this._nonce!==null?e.push([r,ie(this._nonce)]):e.push([s]),this._balance!==null?e.push([r,ie(this._balance)]):e.push([s]),this._storageRoot!==null?e.push([r,this._storageRoot]):e.push([s]),this._codeHash!==null?e.push([r,this._codeHash]):e.push([s]),this._codeSize!==null?e.push([r,Qn(this._codeSize)]):e.push([s]),this._version!==null?e.push([r,Qn(this._version)]):e.push([s]),fe.encode(e)}isContract(){if(this._codeHash===null&&this._codeSize===null)throw Error("Insufficient data as codeHash=null and codeSize=null");return this._codeHash!==null&&!Y(this._codeHash,Ht)||this._codeSize!==null&&this._codeSize!==0}isEmpty(){return this._balance!==null&&this.balance!==m||this._nonce!==null&&this.nonce!==m||this._codeHash!==null&&!Y(this.codeHash,Ht)?!1:this.balance===m&&this.nonce===m&&Y(this.codeHash,Ht)}};function rn(t){let{nonce:e,balance:s,storageRoot:r,codeHash:n}=t;if(e===null||s===null||r===null||n===null)throw Error("Partial fields not supported in fromAccountData");return new Ne(e!==void 0?G(he(e)):void 0,s!==void 0?G(he(s)):void 0,r!==void 0?he(r):void 0,n!==void 0?he(n):void 0)}function k1(t){let[e,s,r,n]=t;return new Ne(G(e),G(s),r,n)}function Xo(t){let e=fe.decode(t);if(!Array.isArray(e))throw p("Invalid serialized account input. Must be array");return k1(e)}var Z0=function(t){try{v0(t)}catch{return!1}return/^0x[0-9a-fA-F]{40}$/.test(t)};var nn=function(t,e){return fs(t),fs(e),G(e)===m?Me(fe.encode([t,Uint8Array.from([])])).subarray(-20):Me(fe.encode([t,e])).subarray(-20)},si=function(t,e,s){if(fs(t),fs(e),fs(s),t.length!==20)throw p("Expected from to be of length 20");if(e.length!==32)throw p("Expected salt to be of length 32");return Me(ge(se("0xff"),t,e,Me(s))).subarray(-20)};var Xd=function(t,e=!1){if(fs(t),e&&t.length!==64&&(t=Ns.Point.fromBytes(t).toBytes(!1).slice(1)),t.length!==64)throw p("Expected pubKey to be of length 64");return Me(t).subarray(-20)},ri=Xd,T1=function(t){return fs(t),Ns.getPublicKey(t,!1).slice(1)},J0=function(t){return ri(T1(t))};var hA=new Uint8Array(0);function lc(t,e){let s=t instanceof Uint8Array?t:se(t),r=e instanceof Uint8Array?e:se(e),n=new Uint8Array(32),i=new Uint8Array(32);n.set(s,32-s.length),i.set(r,32-r.length);for(let o=0;o<32;o++){if(n[o]<i[o])return-1;if(n[o]>i[o])return 1}return 0}var pc=class{constructor(e={}){this.checkpoints=[],this.originalBalances=new Map,this.originalCodesAtIndex=new Map,this.accesses=e,this.blockAccessIndex=0}serialize(){return fe.encode(this.raw())}hash(){return Me(this.serialize())}checkpoint(){this.checkpoints.push({accesses:this.cloneAccesses(this.accesses),blockAccessIndex:this.blockAccessIndex})}commit(){this.checkpoints.length>0&&this.checkpoints.pop()}revert(){let e=this.checkpoints.pop();if(!e)return;let s=this.accesses;this.accesses=e.accesses,this.blockAccessIndex=e.blockAccessIndex;for(let[r,n]of Object.entries(s)){if(this.accesses[r]===void 0){let o=new Set(n.storageReads);for(let a of Object.keys(n.storageChanges))o.add(a);this.accesses[r]={nonceChanges:new Map,balanceChanges:new Map,codeChanges:[],storageChanges:{},storageReads:o};continue}let i=this.accesses[r];for(let o of n.storageReads)i.storageReads.add(o);for(let o of Object.keys(n.storageChanges))i.storageChanges[o]===void 0&&i.storageReads.add(o)}}cloneAccesses(e){let s={};for(let[r,n]of Object.entries(e)){let i={};for(let[o,a]of Object.entries(n.storageChanges))i[o]=a.map(([c,f])=>[c,f]);s[r]={nonceChanges:new Map(n.nonceChanges),balanceChanges:new Map(n.balanceChanges),codeChanges:n.codeChanges.map(([o,a])=>[o,a]),storageChanges:i,storageReads:new Set(n.storageReads)}}return s}raw(){let e=[];for(let s of Object.keys(this.accesses).sort().filter(r=>tm(r,this.accesses[r]))){let r=this.accesses[s],n=Object.entries(r.storageChanges).sort((f,u)=>lc(f[0],u[0])).map(([f,u])=>[X0(f),u.sort((l,d)=>l[0]-d[0]).map(([l,d])=>[l,S1(d)])]),i=Array.from(r.storageReads).map(X0).sort((f,u)=>lc(f,u)),o=Array.from(r.balanceChanges.entries()).sort(([f],[u])=>f-u).map(([f,u])=>[f,Q0(u)]),a=Array.from(r.nonceChanges.entries()).sort(([f],[u])=>f-u).map(([f,u])=>[f,Q0(u)]),c=[...r.codeChanges].sort(([f],[u])=>f-u);e.push([s,n,i,o,a,c])}return e}get(e){let s=(typeof e=="string"?e:e.toString()).toLowerCase();return this.accesses[s]}addAddress(e){this.accesses[e]===void 0&&(this.accesses[e]={storageChanges:{},storageReads:new Set,balanceChanges:new Map,nonceChanges:new Map,codeChanges:[]})}addStorageWrite(e,s,r,n,i){let o=em(I(Xi(s))),a=Xi(r),c=i?Xi(i):void 0,f=a.length===0,u=!1;if(c!==void 0?u=I(a)===I(c):f&&(u=!0),u){if(this.accesses[e]!==void 0){let h=this.accesses[e].storageChanges[o];if(h!==void 0){let b=h.filter(([g])=>g!==n);b.length===0?(delete this.accesses[e].storageChanges[o],this.addStorageRead(e,s)):this.accesses[e].storageChanges[o]=b}else this.addStorageRead(e,s)}else this.addStorageRead(e,s);return}this.accesses[e]===void 0&&this.addAddress(e),this.accesses[e].storageChanges[o]===void 0&&(this.accesses[e].storageChanges[o]=[]);let l=this.accesses[e].storageChanges[o],d=l.findIndex(([h])=>h===n);d!==-1?l[d]=[n,a]:l.push([n,a]),this.accesses[e].storageReads.delete(o)}addStorageRead(e,s){this.accesses[e]===void 0&&this.addAddress(e);let r=em(I(Xi(s)));this.accesses[e].storageChanges[r]===void 0&&this.accesses[e].storageReads.add(r)}addBalanceChange(e,s,r,n){this.accesses[e]===void 0&&this.addAddress(e),n!==void 0&&!this.originalBalances.has(e)&&this.originalBalances.set(e,n),this.accesses[e].balanceChanges.set(r,mc(I(Xi(ce(s)))))}cleanupNetZeroBalanceChanges(){for(let[e,s]of this.originalBalances.entries()){let r=this.accesses[e];if(r===void 0||r.balanceChanges.size===0)continue;let n=Array.from(r.balanceChanges.values()),i=n[n.length-1];BigInt(i==="0x"?0:`0x${i.replace(/^0x/,"")}`)===s&&r.balanceChanges.delete(this.blockAccessIndex)}this.originalBalances.clear()}addNonceChange(e,s,r){this.accesses[e]===void 0&&this.addAddress(e),this.accesses[e].nonceChanges.set(r,mc(we(s)))}addCodeChange(e,s,r,n){this.accesses[e]===void 0&&this.addAddress(e);let i=this.accesses[e].codeChanges,o=`${e}-${r}`;!this.originalCodesAtIndex.has(o)&&n!==void 0&&this.originalCodesAtIndex.set(o,n);let a=this.originalCodesAtIndex.get(o),c=i.findIndex(([f])=>f===r);if(c!==-1)a!==void 0&&I(s)===I(a)?i.splice(c,1):i[c]=[r,s];else{if(n!==void 0&&I(s)===I(n))return;i.push([r,s])}}toJSON(){let e=[];for(let[s,r]of Object.entries(this.accesses).sort(([n],[i])=>n.localeCompare(i)).filter(([n,i])=>tm(n,i))){let n=Object.entries(r.storageChanges).sort(([f],[u])=>f.localeCompare(u)).map(([f,u])=>({slot:f,slotChanges:u.sort((l,d)=>l[0]-d[0]).map(([l,d])=>({blockAccessIndex:hc(l),postValue:mc(I(d))}))})),i=Array.from(r.storageReads).sort((f,u)=>Number((f==="0x"?0n:ei(f))-(u==="0x"?0n:ei(u)))),o=Array.from(r.balanceChanges.entries()).sort(([f],[u])=>f-u).map(([f,u])=>({blockAccessIndex:hc(f),postBalance:u})),a=Array.from(r.nonceChanges.entries()).sort(([f],[u])=>f-u).map(([f,u])=>({blockAccessIndex:hc(f),postNonce:u})),c=r.codeChanges.map(([f,u])=>({blockAccessIndex:hc(f),newCode:I(u)}));e.push({address:s,nonceChanges:a,balanceChanges:o,codeChanges:c,storageChanges:n,storageReads:i})}return e}cleanupSelfdestructed(e,s){for(let r of e){let n=this.accesses[r];if(n===void 0)continue;for(let o of Object.keys(n.storageChanges))n.storageReads.add(o);n.storageChanges={},n.nonceChanges.clear(),n.codeChanges=[];let i=this.originalBalances.get(r);s!==void 0?(s.get(r)??BigInt(0))===(i??BigInt(0))&&n.balanceChanges.clear():(i===void 0||i===BigInt(0))&&n.balanceChanges.clear()}}};function Qo(){return new pc}function X0(t){let e=t.slice(2).replace(/^0+/,"");return e===""?Uint8Array.from([]):`0x${$s(e)}`}function S1(t){return Xi(t)}function Q0(t){let e=t.slice(2).replace(/^0+/,"");return e===""?"0x":`0x${$s(e)}`}function Xi(t){let e=t[0];for(;t.length>0&&e.toString()==="0";)t=t.slice(1),e=t[0];return t}function mc(t){return`0x${$s(t.slice(2))}`}function em(t){let e=t.slice(2);return e===""?"0x":`0x${$s(e)}`}function tm(t,e){return!0}function hc(t){return mc(`0x${t.toString(16)}`)}var C1=2e3;function v1(t){let e=0;for(let[,s,r]of t.raw())e+=1+s.length+r.length;return e}function Qd(t,e){let s=e/BigInt(C1);BigInt(v1(t))>s&&L1()}function L1(){throw p("block access list gas limit exceeded")}var ve=class t{constructor(e){if(e.length!==20)throw p("Invalid address length");this.bytes=e}equals(e){return Y(this.bytes,e.bytes)}isZero(){return this.equals(new t(new Uint8Array(20)))}isPrecompileOrSystemAddress(){let e=G(this.bytes),s=m,r=BigInt("0xffff");return e>=s&&e<=r}toString(){return I(this.bytes)}toBytes(){return new Uint8Array(this.bytes)}};function Gt(){return new ve(new Uint8Array(20))}function sm(t){let e=ce(t);if(e.length>20)throw p(`Invalid address, too long: ${e.length}`);return new ve(Q(e,20))}function Ut(t){if(!Z0(t))throw p(`Invalid address input=${t}`);return new ve(se(t))}function rm(t){if(!(t instanceof Uint8Array))throw p("Public key should be Uint8Array");let e=Xd(t);return new ve(e)}function nm(t){if(!(t instanceof Uint8Array))throw p("Private key should be Uint8Array");let e=J0(t);return new ve(e)}var Lr={String:"string",Bytes:"view",Number:"number"},zs={String:"string",Bytes:"view",JSON:"json"};var be={Number:0,BigInt:1,Uint8Array:2,PrefixedHexString:3};function _e(t,e){if(t===null)return null;if(t===void 0)return;if(typeof t=="string"&&!Es(t))throw p(`A string must be provided with a 0x-prefix, given: ${t}`);if(typeof t=="number"&&!Number.isSafeInteger(t))throw p("The provided number is greater than MAX_SAFE_INTEGER (please use an alternative input type)");let s=he(t);switch(e){case be.Uint8Array:return s;case be.BigInt:return G(s);case be.Number:{let r=G(s);if(r>BigInt(Number.MAX_SAFE_INTEGER))throw p("The provided number is greater than MAX_SAFE_INTEGER (please use an alternative output type)");return Number(r)}case be.PrefixedHexString:return I(s);default:throw p("unknown outputType")}}function O1(t){if(t.length===0)return!0;let e=t[0];return!!Array.isArray(e)}function im(t){return!O1(t)}function N1(t){let{index:e,validatorIndex:s,address:r,amount:n}=t,i=_e(e,be.BigInt)===m?new Uint8Array:_e(e,be.Uint8Array),o=_e(s,be.BigInt)===m?new Uint8Array:_e(s,be.Uint8Array),a=r instanceof ve?r.bytes:_e(r,be.Uint8Array),c=_e(n,be.BigInt)===m?new Uint8Array:_e(n,be.Uint8Array);return[i,o,a,c]}var eu=class{constructor(e,s,r,n){this.index=e,this.validatorIndex=s,this.address=r,this.amount=n}raw(){return N1(this)}toValue(){return{index:this.index,validatorIndex:this.validatorIndex,address:this.address.bytes,amount:this.amount}}toJSON(){return{index:we(this.index),validatorIndex:we(this.validatorIndex),address:I(this.address.bytes),amount:we(this.amount)}}};function gc(t){let{index:e,validatorIndex:s,address:r,amount:n}=t,i=_e(e,be.BigInt),o=_e(s,be.BigInt),a=r instanceof ve?r:new ve(he(r)),c=_e(n,be.BigInt);return new eu(i,o,a,c)}function R1(t,e){return t===m||t===le?t:e===void 0?t-Yi:t-(e*lt+BigInt(35))}function G1(t){return t===m||t===le}var on=function(t,e,s,r,n){let i=ge(Q(s,32),Q(r,32)),o=R1(e,n);if(!G1(o))throw p("Invalid signature v value");return Ns.Signature.fromBytes(i).addRecoveryBit(Number(o)).recoverPublicKey(t).toBytes(!1).slice(1)};var om=se("0x05");function am(t){let[e,s,r,n,i,o]=t;return{chainId:I(e),address:I(s),nonce:I(r),yParity:I(n),r:I(i),s:I(o)}}function tu(t){let e=["chainId","address","nonce","yParity","r","s"];for(let s of e)if(t[s]===void 0)throw p(`EIP-7702 authorization list invalid: ${s} is not defined`);return[rt(se(t.chainId)),se(t.address),rt(se(t.nonce)),rt(se(t.yParity)),rt(se(t.r)),rt(se(t.s))]}function U1(t){let{chainId:e,address:s,nonce:r}=t,n=rt(se(e)),i=Q(se(s),20),o=rt(se(r));return[n,i,o]}function D1(t){if(Array.isArray(t)){let[e,s,r]=t;if(s.length!==20)throw p("Cannot sign authority: address length should be 20 bytes");return ge(om,fe.encode([rt(e),s,rt(r)]))}else{let[e,s,r]=U1(t);return ge(om,fe.encode([e,s,r]))}}function F1(t){return Me(D1(t))}function cm(t){let e=Array.isArray(t)?t:tu(t),[s,r,n,i,o,a]=[rt(e[0]),e[1],rt(e[2]),rt(e[3]),rt(e[4]),rt(e[5])],c=F1([s,r,n]),f=on(c,G(i),o,a);return new ve(ri(f))}var us=t=>globalThis.process?.env?.DEBUG?.includes(t)??!1;function su(t,e,s=0){let r=Q(e.toBytes(),32),n;return typeof s=="number"?n=ut(N0(Number(s),!0),32):n=ut(ce(BigInt(s),!0).slice(0,32),32),t(ge(r,n)).slice(0,31)}var ea={BasicData:0,CodeHash:1};var bc=ds(ea.BasicData),yc=ds(ea.CodeHash),fm=31,ni=64,an=128,ii=256,ta=BigInt(256)**BigInt(fm),dm=(t,e)=>{switch(e){case ea.BasicData:return ge(t,bc);case ea.CodeHash:return ge(t,yc);default:return ge(t,e)}};function ru(t){let e;t<an-ni?e=BigInt(ni)+t:e=ta+t;let s=e/BigInt(ii),r=Number(e%BigInt(ii));return{treeIndex:s,subIndex:r}}function nu(t){let e=Math.floor((an+t)/ii),s=(an+t)%ii;return{treeIndex:e,subIndex:s}}var M1=32,lm=4096,Qi=M1*lm,H1=6,um=Qi*H1-1,hm=128;function $1(t,e){let s=new Uint8Array(e*Qi);return s.set(t),s[t.byteLength]=128,s}function V1(t){let e=new Uint8Array(Qi);for(let s=0;s<lm;s++){let r=new Uint8Array(32);r.set(t.subarray(s*31,(s+1)*31),0),e.set(r,s*32)}return I(e)}var mm=t=>{let e=Array.isArray(t)?t:[t],s=[];for(let r of e){let n=Cs(r),i=n.byteLength;if(i===0)throw Error("invalid blob data (0 bytes)");if(i>um)throw Error(`blob data is too large (${i} bytes > ${um} bytes)`);let o=Math.ceil(i/Qi),a=$1(n,o);for(let c=0;c<o;c++){let f=a.subarray(c*Qi,(c+1)*Qi),u=V1(f);s.push(u)}}return s},pm=(t,e)=>{let s=[];for(let r of e)s.push(t.blobToKzgCommitment(r).toLowerCase());return s},gm=(t,e,s)=>e.map((n,i)=>t.computeBlobProof(n,s[i]).toLowerCase()),xc=(t,e)=>{let s=new Uint8Array(32);return s.set([e],0),s.set(Mt(se(t)).subarray(1),1),I(s)},bm=t=>{let e=[];for(let s of t)e.push(xc(s,1));return e};var z1=(t,e)=>{let s=e.reduce(([n,i],o)=>{let a=t.computeCellsAndProofs(o);return[[...n,...a[0]],[...i,...a[1]]]},[[],[]]),r=Array.from({length:hm},(n,i)=>i);return[...s,r]},ym=(t,e)=>z1(t,e)[1];var sa=class{constructor(){this.permits=1,this.promiseResolverQueue=[]}async acquire(){return this.permits>0?(this.permits-=1,Promise.resolve(!0)):new Promise(e=>this.promiseResolverQueue.push(e))}release(){if(this.permits+=1,this.permits>1&&this.promiseResolverQueue.length>0)console.warn("Lock.permits should never be > 0 when there is someone waiting.");else if(this.permits===1&&this.promiseResolverQueue.length>0){this.permits-=1;let e=this.promiseResolverQueue.shift();e&&e(!0)}}};var eo=class t{constructor(e){this._database=e??new Map}async get(e){let s=e instanceof Uint8Array?Ae(e):e.toString();return this._database.get(s)}async put(e,s){let r=e instanceof Uint8Array?Ae(e):e.toString();this._database.set(r,s)}async del(e){let s=e instanceof Uint8Array?Ae(e):e.toString();this._database.delete(s)}async batch(e){for(let s of e)s.type==="del"&&await this.del(s.key),s.type==="put"&&await this.put(s.key,s.value)}shallowCopy(){return new t(this._database)}open(){return Promise.resolve()}};var cn={Deposit:0,Withdrawal:1,Consolidation:2,BuilderDeposit:3,BuilderExit:4},qs=class{get type(){return this.bytes[0]}get data(){return this.bytes.subarray(1)}constructor(e,s){this.bytes=ge(new Uint8Array([e]),s)}};var wc=class{constructor(e){this.maxPoolSize=e,this.currentPoolSize=0,this.queue=[]}executeOrQueue(e,s){this.currentPoolSize<this.maxPoolSize?(this.currentPoolSize++,s(()=>{if(this.currentPoolSize--,this.queue.length>0){this.queue.sort((n,i)=>i.priority-n.priority);let r=this.queue.shift();this.executeOrQueue(r.priority,r.fn)}})):this.queue.push({priority:e,fn:s})}finished(){return this.currentPoolSize===0}};var ra=256,fn=class{constructor(e,s){if(s?.customCrypto.keccak256!==void 0?this.keccakFunction=s.customCrypto.keccak256:this.keccakFunction=Me,!e)this.bitvector=new Uint8Array(ra);else{if(e.length!==ra)throw p("bitvectors must be 2048 bits long");this.bitvector=e}}add(e){e=this.keccakFunction(e);let s=2047;for(let r=0;r<3;r++){let n=new DataView(e.buffer).getUint16(r*2),i=s&n,o=i>>3,a=1<<i%8;this.bitvector[ra-o-1]|=a}}check(e){e=this.keccakFunction(e);let s=2047,r=!0;for(let n=0;n<3&&r;n++){let i=new DataView(e.buffer).getUint16(n*2),o=s&i,a=o>>3,c=1<<o%8;r=(this.bitvector[ra-a-1]&c)!==0}return!!r}multiCheck(e){return e.every(s=>this.check(s))}or(e){for(let s=0;s<=ra;s++)this.bitvector[s]=this.bitvector[s]|e.bitvector[s]}};var $t={name:"mainnet",chainId:1,defaultHardfork:"prague",consensus:{type:"pow",algorithm:"ethash",ethash:{}},comment:"The Ethereum main chain",url:"https://ethstats.net/",genesis:{gasLimit:5e3,difficulty:17179869184,nonce:"0x0000000000000042",extraData:"0x11bbe8db4e347b4e8c937c1c8370e4b5ed33adb3db69cbdb7a38e1e50b1b82fa"},depositContractAddress:"0x00000000219ab540356cBB839Cbe05303d7705Fa",hardforks:[{name:"chainstart",block:0,forkHash:"0xfc64ec04"},{name:"homestead",block:115e4,forkHash:"0x97c2c34c"},{name:"dao",block:192e4,forkHash:"0x91d1f948"},{name:"tangerineWhistle",block:2463e3,forkHash:"0x7a64da13"},{name:"spuriousDragon",block:2675e3,forkHash:"0x3edd5b10"},{name:"byzantium",block:437e4,forkHash:"0xa00bc324"},{name:"constantinople",block:728e4,forkHash:"0x668db0af"},{name:"petersburg",block:728e4,forkHash:"0x668db0af"},{name:"istanbul",block:9069e3,forkHash:"0x879d6e30"},{name:"muirGlacier",block:92e5,forkHash:"0xe029e991"},{name:"berlin",block:12244e3,forkHash:"0x0eb440f6"},{name:"london",block:12965e3,forkHash:"0xb715077d"},{name:"arrowGlacier",block:13773e3,forkHash:"0x20c327fc"},{name:"grayGlacier",block:1505e4,forkHash:"0xf0afd0e3"},{name:"paris",block:15537394,forkHash:"0xf0afd0e3"},{name:"mergeNetsplitBlock",block:null,forkHash:null},{name:"shanghai",block:null,timestamp:"1681338455",forkHash:"0xdce96c2d"},{name:"cancun",block:null,timestamp:"1710338135",forkHash:"0x9f3d2254"},{name:"prague",block:null,timestamp:"1746612311",forkHash:"0xc376cf8b"},{name:"osaka",block:null,timestamp:"1764798551",forkHash:"0x5167e2a6"},{name:"bpo1",block:null,timestamp:"1765290071",forkHash:"0xcba2a1c0"},{name:"bpo2",block:null,timestamp:"1767747671",forkHash:"0x07c9462e"},{name:"amsterdam",block:null}],bootstrapNodes:[{ip:"18.138.108.67",port:30303,id:"d860a01f9722d78051619d1e2351aba3f43f943f6f00718d1b9baa4101932a1f5011f16bb2b1bb35db20d6fe28fa0bf09636d26a87d31de9ec6203eeedb1f666",location:"ap-southeast-1-001",comment:"bootnode-aws-ap-southeast-1-001"},{ip:"3.209.45.79",port:30303,id:"22a8232c3abc76a16ae9d6c3b164f98775fe226f0917b0ca871128a74a8e9630b458460865bab457221f1d448dd9791d24c4e5d88786180ac185df813a68d4de",location:"us-east-1-001",comment:"bootnode-aws-us-east-1-001"},{ip:"65.108.70.101",port:30303,id:"2b252ab6a1d0f971d9722cb839a42cb81db019ba44c08754628ab4a823487071b5695317c8ccd085219c3a03af063495b2f1da8d18218da2d6a82981b45e6ffc",location:"eu-west-1-001",comment:"bootnode-hetzner-hel"},{ip:"157.90.35.166",port:30303,id:"4aeb4ab6c14b23e2c4cfdce879c04b0748a20d8e9b59e25ded2a08143e265c6c25936e74cbc8e641e3312ca288673d91f2f93f8e277de3cfa444ecdaaf982052",location:"eu-central-1-001",comment:"bootnode-hetzner-fsn"}],dnsNetworks:["enrtree://AKA3AM6LPBYEUDMVNU3BSVQJ5AD45Y7YPOHJLEF6W26QOE4VTUDPE@all.mainnet.ethdisco.net"]};var dn=Ft(wm(),1);var ou=[0,1996959894,3993919788,2567524794,124634137,1886057615,3915621685,2657392035,249268274,2044508324,3772115230,2547177864,162941995,2125561021,3887607047,2428444049,498536548,1789927666,4089016648,2227061214,450548861,1843258603,4107580753,2211677639,325883990,1684777152,4251122042,2321926636,335633487,1661365465,4195302755,2366115317,997073096,1281953886,3579855332,2724688242,1006888145,1258607687,3524101629,2768942443,901097722,1119000684,3686517206,2898065728,853044451,1172266101,3705015759,2882616665,651767980,1373503546,3369554304,3218104598,565507253,1454621731,3485111705,3099436303,671266974,1594198024,3322730930,2970347812,795835527,1483230225,3244367275,3060149565,1994146192,31158534,2563907772,4023717930,1907459465,112637215,2680153253,3904427059,2013776290,251722036,2517215374,3775830040,2137656763,141376813,2439277719,3865271297,1802195444,476864866,2238001368,4066508878,1812370925,453092731,2181625025,4111451223,1706088902,314042704,2344532202,4240017532,1658658271,366619977,2362670323,4224994405,1303535960,984961486,2747007092,3569037538,1256170817,1037604311,2765210733,3554079995,1131014506,879679996,2909243462,3663771856,1141124467,855842277,2852801631,3708648649,1342533948,654459306,3188396048,3373015174,1466479909,544179635,3110523913,3462522015,1591671054,702138776,2966460450,3352799412,1504918807,783551873,3082640443,3233442989,3988292384,2596254646,62317068,1957810842,3939845945,2647816111,81470997,1943803523,3814918930,2489596804,225274430,2053790376,3826175755,2466906013,167816743,2097651377,4027552580,2265490386,503444072,1762050814,4150417245,2154129355,426522225,1852507879,4275313526,2312317920,282753626,1742555852,4189708143,2394877945,397917763,1622183637,3604390888,2714866558,953729732,1340076626,3518719985,2797360999,1068828381,1219638859,3624741850,2936675148,906185462,1090812512,3747672003,2825379669,829329135,1181335161,3412177804,3160834842,628085408,1382605366,3423369109,3138078467,570562233,1426400815,3317316542,2998733608,733239954,1555261956,3268935591,3050360625,752459403,1541320221,2607071920,3965973030,1969922972,40735498,2617837225,3943577151,1913087877,83908371,2512341634,3803740692,2075208622,213261112,2463272603,3855990285,2094854071,198958881,2262029012,4057260610,1759359992,534414190,2176718541,4139329115,1873836001,414664567,2282248934,4279200368,1711684554,285281116,2405801727,4167216745,1634467795,376229701,2685067896,3608007406,1308918612,956543938,2808555105,3495958263,1231636301,1047427035,2932959818,3654703836,1088359270,936918e3,2847714899,3736837829,1202900863,817233897,3183342108,3401237130,1404277552,615818150,3134207493,3453421203,1423857449,601450431,3009837614,3294710456,1567103746,711928724,3020668471,3272380065,1510334235,755167117];typeof Int32Array<"u"&&(ou=new Int32Array(ou));var j1=(t,e)=>{let s=e===0?0:~~e^-1;for(let r=0;r<t.length;r++)s=ou[(s^t[r])&255]^s>>>8;return s^-1},Em=(t,e)=>j1(t,e)>>>0;var ia={Mainnet:1,Sepolia:11155111,Holesky:17e3,Hoodi:560048},rI=Object.entries(ia).reduce((t,[e,s])=>(t[s]=e,t),{}),nI={[ia.Mainnet]:{name:"mainnet",blockNumber:m,stateRoot:se("0xd7f8974fb5ac78d9ac099b9ad5018bedc2ce0a72dad1827a1709da30580f0544")},[ia.Sepolia]:{name:"sepolia",blockNumber:m,stateRoot:se("0x5eb6e371a698b8d68f665192350ffcecbbbf322916f4b51bd79bb6887da3f494")},[ia.Holesky]:{name:"holesky",blockNumber:m,stateRoot:se("0x69d8c9d72f6fa4ad42d4702b433707212f90db395eb54dc20bc85de253788783")},[ia.Hoodi]:{name:"hoodi",blockNumber:m,stateRoot:se("0xda87d7f5f91c51508791bbcbd4aa5baf04917830b86985eeb9ad3d5bfb657576")}},v={Chainstart:"chainstart",Homestead:"homestead",Dao:"dao",TangerineWhistle:"tangerineWhistle",SpuriousDragon:"spuriousDragon",Byzantium:"byzantium",Constantinople:"constantinople",Petersburg:"petersburg",Istanbul:"istanbul",MuirGlacier:"muirGlacier",Berlin:"berlin",London:"london",ArrowGlacier:"arrowGlacier",GrayGlacier:"grayGlacier",MergeNetsplitBlock:"mergeNetsplitBlock",Paris:"paris",Shanghai:"shanghai",Cancun:"cancun",Prague:"prague",Osaka:"osaka",Bpo1:"bpo1",Bpo2:"bpo2",Bpo3:"bpo3",Bpo4:"bpo4",Bpo5:"bpo5",Amsterdam:"amsterdam"},Rs={ProofOfStake:"pos",ProofOfWork:"pow",ProofOfAuthority:"poa"},Or={Ethash:"ethash",Clique:"clique",Casper:"casper"};var to={1:{minimumHardfork:v.Chainstart},606:{minimumHardfork:v.Chainstart},608:{minimumHardfork:v.Homestead},607:{minimumHardfork:v.TangerineWhistle},609:{minimumHardfork:v.SpuriousDragon},1013:{minimumHardfork:v.Constantinople},1716:{minimumHardfork:v.Constantinople},1679:{minimumHardfork:v.Constantinople},2384:{minimumHardfork:v.Istanbul},8024:{minimumHardfork:v.Amsterdam,requiredEIPs:[]},1153:{minimumHardfork:v.Chainstart},1559:{minimumHardfork:v.Berlin,requiredEIPs:[2930]},2565:{minimumHardfork:v.Byzantium},2537:{minimumHardfork:v.Chainstart},2718:{minimumHardfork:v.Chainstart},2780:{minimumHardfork:v.Chainstart,requiredEIPs:[7708]},2929:{minimumHardfork:v.Chainstart},2930:{minimumHardfork:v.Istanbul,requiredEIPs:[2718,2929]},2935:{minimumHardfork:v.Chainstart},3198:{minimumHardfork:v.London},3529:{minimumHardfork:v.Berlin,requiredEIPs:[2929]},3540:{minimumHardfork:v.London,requiredEIPs:[3541,3860]},3541:{minimumHardfork:v.Berlin},3554:{minimumHardfork:v.MuirGlacier},3607:{minimumHardfork:v.Chainstart},3651:{minimumHardfork:v.London,requiredEIPs:[2929]},3670:{minimumHardfork:v.London,requiredEIPs:[3540]},3675:{minimumHardfork:v.London},3855:{minimumHardfork:v.Chainstart},3860:{minimumHardfork:v.SpuriousDragon},4200:{minimumHardfork:v.London,requiredEIPs:[3540,3670]},4345:{minimumHardfork:v.London},4399:{minimumHardfork:v.London},4750:{minimumHardfork:v.London,requiredEIPs:[3540,3670,5450]},4788:{minimumHardfork:v.Cancun},4844:{minimumHardfork:v.Paris,requiredEIPs:[1559,2718,2930,4895]},4895:{minimumHardfork:v.Paris},5133:{minimumHardfork:v.GrayGlacier},5450:{minimumHardfork:v.London,requiredEIPs:[3540,3670,4200,4750]},5656:{minimumHardfork:v.Shanghai},6110:{minimumHardfork:v.Cancun,requiredEIPs:[7685]},6206:{minimumHardfork:v.London,requiredEIPs:[4750,5450]},6780:{minimumHardfork:v.London},7002:{minimumHardfork:v.Paris,requiredEIPs:[7685]},7069:{minimumHardfork:v.Berlin,requiredEIPs:[2929]},7251:{minimumHardfork:v.Paris,requiredEIPs:[7685]},7480:{minimumHardfork:v.London,requiredEIPs:[3540,3670]},7516:{minimumHardfork:v.Paris,requiredEIPs:[4844]},7594:{minimumHardfork:v.Paris,requiredEIPs:[4844]},7620:{minimumHardfork:v.London,requiredEIPs:[3540,3541,3670]},7623:{minimumHardfork:v.Chainstart,requiredEIPs:[]},7685:{minimumHardfork:v.Cancun,requiredEIPs:[3675]},7691:{minimumHardfork:v.Paris,requiredEIPs:[4844]},7918:{minimumHardfork:v.Paris,requiredEIPs:[4844]},7692:{minimumHardfork:v.Cancun,requiredEIPs:[3540,3670,4200,4750,5450,6206,7069,7480,7620,7698]},7698:{minimumHardfork:v.London,requiredEIPs:[3540,7620]},7702:{minimumHardfork:v.Cancun,requiredEIPs:[2718,2929,2930]},7823:{minimumHardfork:v.Byzantium},7709:{minimumHardfork:v.Chainstart,requiredEIPs:[2935]},7825:{minimumHardfork:v.Chainstart,requiredEIPs:[]},7864:{minimumHardfork:v.London},7883:{minimumHardfork:v.Chainstart},7778:{minimumHardfork:v.Amsterdam,requiredEIPs:[]},7928:{minimumHardfork:v.Prague,requiredEIPs:[]},7939:{minimumHardfork:v.Chainstart,requiredEIPs:[]},7951:{minimumHardfork:v.Chainstart,requiredEIPs:[]},7934:{minimumHardfork:v.Chainstart,requiredEIPs:[]},7708:{minimumHardfork:v.Chainstart,requiredEIPs:[1559,4788,6780]},7843:{minimumHardfork:v.Cancun,requiredEIPs:[]},7954:{minimumHardfork:v.Amsterdam,requiredEIPs:[]},7976:{minimumHardfork:v.Chainstart,requiredEIPs:[7623]},7981:{minimumHardfork:v.Amsterdam,requiredEIPs:[2930,7976]},7997:{minimumHardfork:v.Constantinople,requiredEIPs:[]},8037:{minimumHardfork:v.Amsterdam,requiredEIPs:[2780,6780,7702,7825,7976,7981]},8038:{minimumHardfork:v.Amsterdam,requiredEIPs:[2929]},8246:{minimumHardfork:v.Amsterdam,requiredEIPs:[6780]},8282:{minimumHardfork:v.Amsterdam,requiredEIPs:[7685]}};var au={chainstart:{eips:[1]},homestead:{eips:[606]},dao:{eips:[]},tangerineWhistle:{eips:[608]},spuriousDragon:{eips:[607]},byzantium:{eips:[609]},constantinople:{eips:[1013]},petersburg:{eips:[1716]},istanbul:{eips:[1679]},muirGlacier:{eips:[2384]},berlin:{eips:[2565,2929,2718,2930]},london:{eips:[1559,3198,3529,3541]},arrowGlacier:{eips:[4345]},grayGlacier:{eips:[5133]},paris:{consensus:{type:"pos",algorithm:"casper",casper:{}},eips:[3675,4399]},mergeNetsplitBlock:{eips:[]},shanghai:{eips:[3651,3855,3860,4895]},cancun:{eips:[1153,4844,4788,5656,6780,7516]},prague:{eips:[2537,2935,6110,7002,7251,7623,7685,7691,7702]},osaka:{eips:[7594,7823,7825,7883,7892,7939,7951,7918]},bpo1:{eips:[],params:{target:10,max:15,blobGasPriceUpdateFraction:8346193}},bpo2:{eips:[],params:{target:14,max:21,blobGasPriceUpdateFraction:11684671}},amsterdam:{eips:[2780,7708,7843,7778,7928,7954,7976,7981,7997,8024,8037,8038,8246,8282]}};var es=class{constructor(e){this._eips=[],this._paramsCache={},this._activatedEIPsCache=[],this.events=new dn.default,this._chainParams=JSON.parse(JSON.stringify(e.chain)),this.DEFAULT_HARDFORK=this._chainParams.defaultHardfork??v.Prague,this.HARDFORK_CHANGES=this.hardforks().map(s=>[s.name,(this._chainParams.customHardforks&&this._chainParams.customHardforks[s.name])??au[s.name]]),this._hardfork=this.DEFAULT_HARDFORK,this._params=e.params?JSON.parse(JSON.stringify(e.params)):{},e.hardfork!==void 0&&this.setHardfork(e.hardfork),e.eips&&this.setEIPs(e.eips),this.customCrypto=e.customCrypto??{},Object.keys(this._paramsCache).length===0&&(this._buildParamsCache(),this._buildActivatedEIPsCache())}updateParams(e){for(let[s,r]of Object.entries(e))s in this._params?this._params[s]=JSON.parse(JSON.stringify({...this._params[s],...e[s]})):this._params[s]=JSON.parse(JSON.stringify(r));this._buildParamsCache()}resetParams(e){this._params=JSON.parse(JSON.stringify(e)),this._buildParamsCache()}setHardfork(e){let s=!1;for(let r of this.HARDFORK_CHANGES)r[0]===e&&(this._hardfork!==e&&(this._hardfork=e,this._buildParamsCache(),this._buildActivatedEIPsCache(),this.events.emit("hardforkChanged",e)),s=!0);if(!s)throw p(`Hardfork with name ${e} not supported`)}getHardforkBy(e){let s=_e(e.blockNumber,be.BigInt),r=_e(e.timestamp,be.BigInt),n=this.hardforks().filter(c=>c.block!==null||c.timestamp!==void 0),i=n.findIndex(c=>s!==void 0&&c.block!==null&&BigInt(c.block)>s||r!==void 0&&c.timestamp!==void 0&&BigInt(c.timestamp)>r);if(i===-1)i=n.length;else if(i===0)throw Error("Must have at least one hardfork at block 0");if(r===void 0){let c=n.slice(0,i).reverse().findIndex(f=>f.block!==null);i=i-c}i=i-1;let o=i;for(;i<n.length-1&&!(n[i].block!==n[i+1].block||n[i].timestamp!==n[i+1].timestamp);i++);if(r!==void 0){if(n.slice(0,o).reduce((u,l)=>Math.max(Number(l.timestamp??"0"),u),0)>r)throw Error("Maximum HF determined by timestamp is lower than the block number HF");if(n.slice(i+1).reduce((u,l)=>Math.min(Number(l.timestamp??r),u),Number(r))<r)throw Error("Maximum HF determined by block number is lower than timestamp HF")}return n[i].name}setHardforkBy(e){let s=this.getHardforkBy(e);return this.setHardfork(s),s}_getHardfork(e){let s=this.hardforks();for(let r of s)if(r.name===e)return r;return null}setEIPs(e=[]){for(let s of e){if(!(s in to))throw p(`${s} not supported`);let r=this.gteHardfork(to[s].minimumHardfork);if(!r)throw p(`${s} cannot be activated on hardfork ${this.hardfork()}, minimumHardfork: ${r}`)}this._eips=e,this._buildParamsCache(),this._buildActivatedEIPsCache();for(let s of e)if(to[s].requiredEIPs!==void 0){for(let r of to[s].requiredEIPs)if(!(e.includes(r)||this.isActivatedEIP(r)))throw p(`${s} requires EIP ${r}, but is not included in the EIP list`)}}_mergeWithParamsCache(e){for(let[s,r]of Object.entries(e))this._paramsCache[s]=r}_buildParamsCache(){this._paramsCache={};let e=this.hardfork();for(let s of this.HARDFORK_CHANGES){if("eips"in s[1]){let n=s[1].eips??[];for(let i of n)this._params[i]!==void 0&&this._params[i]!==null&&this._mergeWithParamsCache(this._params[i])}let r=this._params[s[0]];if(r!=null&&this._mergeWithParamsCache(r),s[1].params!==void 0&&s[1].params!==null&&this._mergeWithParamsCache(s[1].params),s[0]===e)break}for(let s of this._eips)this._params[s]!==void 0&&this._params[s]!==null&&this._mergeWithParamsCache(this._params[s])}_buildActivatedEIPsCache(){this._activatedEIPsCache=[];for(let[e,s]of this.HARDFORK_CHANGES)this.gteHardfork(e)&&"eips"in s&&(this._activatedEIPsCache=this._activatedEIPsCache.concat(s.eips??[]));this._activatedEIPsCache=this._activatedEIPsCache.concat(this._eips)}param(e){if(!(e in this._paramsCache))throw p(`Missing parameter value for ${e}`);let s=this._paramsCache[e];return BigInt(s??0)}paramByHardfork(e,s){let r;for(let n of this.HARDFORK_CHANGES){if("eips"in n[1]){let i=n[1].eips;for(let o of i){let c=this._params[o]?.[e];c!==void 0&&(r=c)}}else{let i=n[1].params?.[e];i!==void 0&&(r=i)}if(n[0]===s)break}if(r===void 0)throw p(`Missing parameter value for ${e}`);return BigInt(r??0)}paramByEIP(e,s){if(!(s in to))throw p(`${s} not supported`);let r=this._params[s];if(r?.[e]===void 0)throw p(`Missing parameter value for ${e}`);let n=r[e];return BigInt(n??0)}paramByBlock(e,s,r){let n=this.getHardforkBy({blockNumber:s,timestamp:r});return this.paramByHardfork(e,n)}getBlobGasSchedule(){return this.gteHardfork(v.Bpo1)?{targetBlobGasPerBlock:this.param("target")*this.param("blobGasPerBlob"),maxBlobGasPerBlock:this.param("max")*this.param("blobGasPerBlob"),blobGasPriceUpdateFraction:this.param("blobGasPriceUpdateFraction")}:{targetBlobGasPerBlock:this.param("targetBlobGasPerBlock"),maxBlobGasPerBlock:this.param("maxBlobGasPerBlock"),blobGasPriceUpdateFraction:this.param("blobGasPriceUpdateFraction")}}isActivatedEIP(e){return!!this._activatedEIPsCache.includes(e)}hardforkIsActiveOnBlock(e,s){s=_e(s,be.BigInt),e=e??this._hardfork;let r=this.hardforkBlock(e);return typeof r=="bigint"&&r!==m&&s>=r}activeOnBlock(e){return this.hardforkIsActiveOnBlock(null,e)}hardforkGteHardfork(e,s){e=e??this._hardfork;let r=this.hardforks(),n=-1,i=-1,o=0;for(let a of r)a.name===e&&(n=o),a.name===s&&(i=o),o+=1;return n>=i&&i!==-1}gteHardfork(e){return this.hardforkGteHardfork(null,e)}hardforkBlock(e){e=e??this._hardfork;let s=this._getHardfork(e)?.block;return s==null?null:BigInt(s)}hardforkTimestamp(e){e=e??this._hardfork;let s=this._getHardfork(e)?.timestamp;return s==null?null:BigInt(s)}eipBlock(e){for(let s of this.HARDFORK_CHANGES){let r=s[1];if("eips"in r&&r.eips.includes(e))return this.hardforkBlock(s[0])}return null}eipTimestamp(e){for(let s of this.HARDFORK_CHANGES){let r=s[1];if("eips"in r&&r.eips.includes(e))return this.hardforkTimestamp(s[0])}return null}nextHardforkBlockOrTimestamp(e){let s=e??this._hardfork,r=this.hardforks(),n=r.findIndex(f=>f.name===s);if(s===v.Paris&&(n-=1),n<0)return null;let i=r[n],o=i.timestamp??i.block;if(o==null)return null;let a=r.slice(n+1).find(f=>{let u=f.timestamp??f.block;return u!=null&&u!==o});if(a===void 0)return null;let c=a.timestamp??a.block;return c==null?null:BigInt(c)}_calcForkHash(e,s){let r=new Uint8Array(0),n=0;for(let a of this.hardforks()){let{block:c,timestamp:f,name:u}=a,l=f??c;if(l=l!==null?Number(l):null,typeof l=="number"&&l!==0&&l!==n&&u!==v.Paris){let d=se(`0x${l.toString(16).padStart(16,"0")}`);r=ge(r,d),n=l}if(a.name===e)break}let i=ge(s,r);return I(ds(Em(i)>>>0))}forkHash(e,s){e=e??this._hardfork;let r=this._getHardfork(e);if(r===null||r?.block===null&&r?.timestamp===void 0)throw p("No fork hash calculation possible for future hardfork");if(r?.forkHash!==null&&r?.forkHash!==void 0)return r.forkHash;if(!s)throw p("genesisHash required for forkHash calculation");return this._calcForkHash(e,s)}hardforkForForkHash(e){let s=this.hardforks().filter(r=>r.forkHash===e);return s.length>=1?s[s.length-1]:null}setForkHashes(e){for(let s of this.hardforks()){let r=s.timestamp??s.block;(s.forkHash===null||s.forkHash===void 0)&&r!==null&&r!==void 0&&(s.forkHash=this.forkHash(s.name,e))}}genesis(){return this._chainParams.genesis}hardforks(){let e=this._chainParams.hardforks;if(this._chainParams.customHardforks!==void 0){let s=new Set(e.map(n=>n.name)),r=Object.keys(this._chainParams.customHardforks).filter(n=>!s.has(n)).map(n=>({name:n,block:null}));return[...e,...r]}return e}bootstrapNodes(){return this._chainParams.bootstrapNodes}dnsNetworks(){return this._chainParams.dnsNetworks}hardfork(){return this._hardfork}chainId(){return BigInt(this._chainParams.chainId)}chainName(){return this._chainParams.name}eips(){return this._eips}consensusType(){let e=this.hardfork(),s;for(let r of this.HARDFORK_CHANGES)if("consensus"in r[1]&&(s=r[1].consensus.type),r[0]===e)break;return s??this._chainParams.consensus.type}consensusAlgorithm(){let e=this.hardfork(),s;for(let r of this.HARDFORK_CHANGES)if("consensus"in r[1]&&(s=r[1].consensus.algorithm),r[0]===e)break;return s??this._chainParams.consensus.algorithm}consensusConfig(){let e=this.hardfork(),s;for(let r of this.HARDFORK_CHANGES){if("consensus"in r[1]){let n=r[1],i=n.consensus.algorithm;s=n.consensus[i]}if(r[0]===e)break}return s??this._chainParams.consensus[this.consensusAlgorithm()]??{}}copy(){let e=Object.assign(Object.create(Object.getPrototypeOf(this)),this);return e.events=new dn.default,e}};function _m(t,e,s={}){return new es({chain:{...e,...t},...s})}var oi={BasicData:"basicData",CodeHash:"codeHash",Code:"code",Storage:"storage"};var so=typeof performance=="object"&&performance&&typeof performance.now=="function"?performance:Date,Im=new Set,cu=typeof process=="object"&&process?process:{},Bm=(t,e,s,r)=>{typeof cu.emitWarning=="function"?cu.emitWarning(t,e,s,r):console.error(`[${s}] ${e}: ${t}`)},_c=globalThis.AbortController,Am=globalThis.AbortSignal;if(typeof _c>"u"){Am=class{onabort;_onabort=[];reason;aborted=!1;addEventListener(r,n){this._onabort.push(n)}},_c=class{constructor(){e()}signal=new Am;abort(r){if(!this.signal.aborted){this.signal.reason=r,this.signal.aborted=!0;for(let n of this.signal._onabort)n(r);this.signal.onabort?.(r)}}};let t=cu.env?.LRU_CACHE_IGNORE_AC_WARNING!=="1",e=()=>{t&&(t=!1,Bm("AbortController is not defined. If using lru-cache in node 14, load an AbortController polyfill from the `node-abort-controller` package. A minimal polyfill is provided for use by LRUCache.fetch(), but it should not be relied upon in other contexts (eg, passing it to other APIs that use AbortController/AbortSignal might have undesirable effects). You may disable this with LRU_CACHE_IGNORE_AC_WARNING=1 in the env.","NO_ABORT_CONTROLLER","ENOTSUP",e))}}var Z1=t=>!Im.has(t),zI=Symbol("type"),un=t=>t&&t===Math.floor(t)&&t>0&&isFinite(t),km=t=>un(t)?t<=Math.pow(2,8)?Uint8Array:t<=Math.pow(2,16)?Uint16Array:t<=Math.pow(2,32)?Uint32Array:t<=Number.MAX_SAFE_INTEGER?ro:null:null,ro=class extends Array{constructor(e){super(e),this.fill(0)}},fu=class t{heap;length;static#e=!1;static create(e){let s=km(e);if(!s)return[];t.#e=!0;let r=new t(e,s);return t.#e=!1,r}constructor(e,s){if(!t.#e)throw new TypeError("instantiate Stack using Stack.create(n)");this.heap=new s(e),this.length=0}push(e){this.heap[this.length++]=e}pop(){return this.heap[--this.length]}},ln=class t{#e;#t;#r;#n;#u;#p;ttl;ttlResolution;ttlAutopurge;updateAgeOnGet;updateAgeOnHas;allowStale;noDisposeOnSet;noUpdateTTL;maxEntrySize;sizeCalculation;noDeleteOnFetchRejection;noDeleteOnStaleGet;allowStaleOnFetchAbort;allowStaleOnFetchRejection;ignoreFetchAbort;#a;#x;#c;#o;#s;#h;#g;#l;#f;#w;#d;#E;#_;#b;#A;#S;#m;static unsafeExposeInternals(e){return{starts:e.#_,ttls:e.#b,sizes:e.#E,keyMap:e.#c,keyList:e.#o,valList:e.#s,next:e.#h,prev:e.#g,get head(){return e.#l},get tail(){return e.#f},free:e.#w,isBackgroundFetch:s=>e.#i(s),backgroundFetch:(s,r,n,i)=>e.#N(s,r,n,i),moveToTail:s=>e.#v(s),indexes:s=>e.#I(s),rindexes:s=>e.#B(s),isStale:s=>e.#y(s)}}get max(){return this.#e}get maxSize(){return this.#t}get calculatedSize(){return this.#x}get size(){return this.#a}get fetchMethod(){return this.#u}get memoMethod(){return this.#p}get dispose(){return this.#r}get disposeAfter(){return this.#n}constructor(e){let{max:s=0,ttl:r,ttlResolution:n=1,ttlAutopurge:i,updateAgeOnGet:o,updateAgeOnHas:a,allowStale:c,dispose:f,disposeAfter:u,noDisposeOnSet:l,noUpdateTTL:d,maxSize:h=0,maxEntrySize:b=0,sizeCalculation:g,fetchMethod:y,memoMethod:w,noDeleteOnFetchRejection:_,noDeleteOnStaleGet:R,allowStaleOnFetchRejection:x,allowStaleOnFetchAbort:S,ignoreFetchAbort:P}=e;if(s!==0&&!un(s))throw new TypeError("max option must be a nonnegative integer");let H=s?km(s):Array;if(!H)throw new Error("invalid max value: "+s);if(this.#e=s,this.#t=h,this.maxEntrySize=b||this.#t,this.sizeCalculation=g,this.sizeCalculation){if(!this.#t&&!this.maxEntrySize)throw new TypeError("cannot set sizeCalculation without setting maxSize or maxEntrySize");if(typeof this.sizeCalculation!="function")throw new TypeError("sizeCalculation set to non-function")}if(w!==void 0&&typeof w!="function")throw new TypeError("memoMethod must be a function if defined");if(this.#p=w,y!==void 0&&typeof y!="function")throw new TypeError("fetchMethod must be a function if specified");if(this.#u=y,this.#S=!!y,this.#c=new Map,this.#o=new Array(s).fill(void 0),this.#s=new Array(s).fill(void 0),this.#h=new H(s),this.#g=new H(s),this.#l=0,this.#f=0,this.#w=fu.create(s),this.#a=0,this.#x=0,typeof f=="function"&&(this.#r=f),typeof u=="function"?(this.#n=u,this.#d=[]):(this.#n=void 0,this.#d=void 0),this.#A=!!this.#r,this.#m=!!this.#n,this.noDisposeOnSet=!!l,this.noUpdateTTL=!!d,this.noDeleteOnFetchRejection=!!_,this.allowStaleOnFetchRejection=!!x,this.allowStaleOnFetchAbort=!!S,this.ignoreFetchAbort=!!P,this.maxEntrySize!==0){if(this.#t!==0&&!un(this.#t))throw new TypeError("maxSize must be a positive integer if specified");if(!un(this.maxEntrySize))throw new TypeError("maxEntrySize must be a positive integer if specified");this.#H()}if(this.allowStale=!!c,this.noDeleteOnStaleGet=!!R,this.updateAgeOnGet=!!o,this.updateAgeOnHas=!!a,this.ttlResolution=un(n)||n===0?n:1,this.ttlAutopurge=!!i,this.ttl=r||0,this.ttl){if(!un(this.ttl))throw new TypeError("ttl must be a positive integer if specified");this.#R()}if(this.#e===0&&this.ttl===0&&this.#t===0)throw new TypeError("At least one of max, maxSize, or ttl is required");if(!this.ttlAutopurge&&!this.#e&&!this.#t){let T="LRU_CACHE_UNBOUNDED";Z1(T)&&(Im.add(T),Bm("TTL caching without ttlAutopurge, max, or maxSize can result in unbounded memory consumption.","UnboundedCacheWarning",T,t))}}getRemainingTTL(e){return this.#c.has(e)?1/0:0}#R(){let e=new ro(this.#e),s=new ro(this.#e);this.#b=e,this.#_=s,this.#G=(i,o,a=so.now())=>{if(s[i]=o!==0?a:0,e[i]=o,o!==0&&this.ttlAutopurge){let c=setTimeout(()=>{this.#y(i)&&this.#k(this.#o[i],"expire")},o+1);c.unref&&c.unref()}},this.#P=i=>{s[i]=e[i]!==0?so.now():0},this.#T=(i,o)=>{if(e[o]){let a=e[o],c=s[o];if(!a||!c)return;i.ttl=a,i.start=c,i.now=r||n();let f=i.now-c;i.remainingTTL=a-f}};let r=0,n=()=>{let i=so.now();if(this.ttlResolution>0){r=i;let o=setTimeout(()=>r=0,this.ttlResolution);o.unref&&o.unref()}return i};this.getRemainingTTL=i=>{let o=this.#c.get(i);if(o===void 0)return 0;let a=e[o],c=s[o];if(!a||!c)return 1/0;let f=(r||n())-c;return a-f},this.#y=i=>{let o=s[i],a=e[i];return!!a&&!!o&&(r||n())-o>a}}#P=()=>{};#T=()=>{};#G=()=>{};#y=()=>!1;#H(){let e=new ro(this.#e);this.#x=0,this.#E=e,this.#C=s=>{this.#x-=e[s],e[s]=0},this.#U=(s,r,n,i)=>{if(this.#i(r))return 0;if(!un(n))if(i){if(typeof i!="function")throw new TypeError("sizeCalculation must be a function");if(n=i(r,s),!un(n))throw new TypeError("sizeCalculation return invalid (expect positive integer)")}else throw new TypeError("invalid size value (must be positive integer). When maxSize or maxEntrySize is used, sizeCalculation or size must be set.");return n},this.#L=(s,r,n)=>{if(e[s]=r,this.#t){let i=this.#t-e[s];for(;this.#x>i;)this.#O(!0)}this.#x+=e[s],n&&(n.entrySize=r,n.totalCalculatedSize=this.#x)}}#C=e=>{};#L=(e,s,r)=>{};#U=(e,s,r,n)=>{if(r||n)throw new TypeError("cannot set size without setting maxSize or maxEntrySize on cache");return 0};*#I({allowStale:e=this.allowStale}={}){if(this.#a)for(let s=this.#f;!(!this.#D(s)||((e||!this.#y(s))&&(yield s),s===this.#l));)s=this.#g[s]}*#B({allowStale:e=this.allowStale}={}){if(this.#a)for(let s=this.#l;!(!this.#D(s)||((e||!this.#y(s))&&(yield s),s===this.#f));)s=this.#h[s]}#D(e){return e!==void 0&&this.#c.get(this.#o[e])===e}*entries(){for(let e of this.#I())this.#s[e]!==void 0&&this.#o[e]!==void 0&&!this.#i(this.#s[e])&&(yield[this.#o[e],this.#s[e]])}*rentries(){for(let e of this.#B())this.#s[e]!==void 0&&this.#o[e]!==void 0&&!this.#i(this.#s[e])&&(yield[this.#o[e],this.#s[e]])}*keys(){for(let e of this.#I()){let s=this.#o[e];s!==void 0&&!this.#i(this.#s[e])&&(yield s)}}*rkeys(){for(let e of this.#B()){let s=this.#o[e];s!==void 0&&!this.#i(this.#s[e])&&(yield s)}}*values(){for(let e of this.#I())this.#s[e]!==void 0&&!this.#i(this.#s[e])&&(yield this.#s[e])}*rvalues(){for(let e of this.#B())this.#s[e]!==void 0&&!this.#i(this.#s[e])&&(yield this.#s[e])}[Symbol.iterator](){return this.entries()}[Symbol.toStringTag]="LRUCache";find(e,s={}){for(let r of this.#I()){let n=this.#s[r],i=this.#i(n)?n.__staleWhileFetching:n;if(i!==void 0&&e(i,this.#o[r],this))return this.get(this.#o[r],s)}}forEach(e,s=this){for(let r of this.#I()){let n=this.#s[r],i=this.#i(n)?n.__staleWhileFetching:n;i!==void 0&&e.call(s,i,this.#o[r],this)}}rforEach(e,s=this){for(let r of this.#B()){let n=this.#s[r],i=this.#i(n)?n.__staleWhileFetching:n;i!==void 0&&e.call(s,i,this.#o[r],this)}}purgeStale(){let e=!1;for(let s of this.#B({allowStale:!0}))this.#y(s)&&(this.#k(this.#o[s],"expire"),e=!0);return e}info(e){let s=this.#c.get(e);if(s===void 0)return;let r=this.#s[s],n=this.#i(r)?r.__staleWhileFetching:r;if(n===void 0)return;let i={value:n};if(this.#b&&this.#_){let o=this.#b[s],a=this.#_[s];if(o&&a){let c=o-(so.now()-a);i.ttl=c,i.start=Date.now()}}return this.#E&&(i.size=this.#E[s]),i}dump(){let e=[];for(let s of this.#I({allowStale:!0})){let r=this.#o[s],n=this.#s[s],i=this.#i(n)?n.__staleWhileFetching:n;if(i===void 0||r===void 0)continue;let o={value:i};if(this.#b&&this.#_){o.ttl=this.#b[s];let a=so.now()-this.#_[s];o.start=Math.floor(Date.now()-a)}this.#E&&(o.size=this.#E[s]),e.unshift([r,o])}return e}load(e){this.clear();for(let[s,r]of e){if(r.start){let n=Date.now()-r.start;r.start=so.now()-n}this.set(s,r.value,r)}}set(e,s,r={}){if(s===void 0)return this.delete(e),this;let{ttl:n=this.ttl,start:i,noDisposeOnSet:o=this.noDisposeOnSet,sizeCalculation:a=this.sizeCalculation,status:c}=r,{noUpdateTTL:f=this.noUpdateTTL}=r,u=this.#U(e,s,r.size||0,a);if(this.maxEntrySize&&u>this.maxEntrySize)return c&&(c.set="miss",c.maxEntrySizeExceeded=!0),this.#k(e,"set"),this;let l=this.#a===0?void 0:this.#c.get(e);if(l===void 0)l=this.#a===0?this.#f:this.#w.length!==0?this.#w.pop():this.#a===this.#e?this.#O(!1):this.#a,this.#o[l]=e,this.#s[l]=s,this.#c.set(e,l),this.#h[this.#f]=l,this.#g[l]=this.#f,this.#f=l,this.#a++,this.#L(l,u,c),c&&(c.set="add"),f=!1;else{this.#v(l);let d=this.#s[l];if(s!==d){if(this.#S&&this.#i(d)){d.__abortController.abort(new Error("replaced"));let{__staleWhileFetching:h}=d;h!==void 0&&!o&&(this.#A&&this.#r?.(h,e,"set"),this.#m&&this.#d?.push([h,e,"set"]))}else o||(this.#A&&this.#r?.(d,e,"set"),this.#m&&this.#d?.push([d,e,"set"]));if(this.#C(l),this.#L(l,u,c),this.#s[l]=s,c){c.set="replace";let h=d&&this.#i(d)?d.__staleWhileFetching:d;h!==void 0&&(c.oldValue=h)}}else c&&(c.set="update")}if(n!==0&&!this.#b&&this.#R(),this.#b&&(f||this.#G(l,n,i),c&&this.#T(c,l)),!o&&this.#m&&this.#d){let d=this.#d,h;for(;h=d?.shift();)this.#n?.(...h)}return this}pop(){try{for(;this.#a;){let e=this.#s[this.#l];if(this.#O(!0),this.#i(e)){if(e.__staleWhileFetching)return e.__staleWhileFetching}else if(e!==void 0)return e}}finally{if(this.#m&&this.#d){let e=this.#d,s;for(;s=e?.shift();)this.#n?.(...s)}}}#O(e){let s=this.#l,r=this.#o[s],n=this.#s[s];return this.#S&&this.#i(n)?n.__abortController.abort(new Error("evicted")):(this.#A||this.#m)&&(this.#A&&this.#r?.(n,r,"evict"),this.#m&&this.#d?.push([n,r,"evict"])),this.#C(s),e&&(this.#o[s]=void 0,this.#s[s]=void 0,this.#w.push(s)),this.#a===1?(this.#l=this.#f=0,this.#w.length=0):this.#l=this.#h[s],this.#c.delete(r),this.#a--,s}has(e,s={}){let{updateAgeOnHas:r=this.updateAgeOnHas,status:n}=s,i=this.#c.get(e);if(i!==void 0){let o=this.#s[i];if(this.#i(o)&&o.__staleWhileFetching===void 0)return!1;if(this.#y(i))n&&(n.has="stale",this.#T(n,i));else return r&&this.#P(i),n&&(n.has="hit",this.#T(n,i)),!0}else n&&(n.has="miss");return!1}peek(e,s={}){let{allowStale:r=this.allowStale}=s,n=this.#c.get(e);if(n===void 0||!r&&this.#y(n))return;let i=this.#s[n];return this.#i(i)?i.__staleWhileFetching:i}#N(e,s,r,n){let i=s===void 0?void 0:this.#s[s];if(this.#i(i))return i;let o=new _c,{signal:a}=r;a?.addEventListener("abort",()=>o.abort(a.reason),{signal:o.signal});let c={signal:o.signal,options:r,context:n},f=(g,y=!1)=>{let{aborted:w}=o.signal,_=r.ignoreFetchAbort&&g!==void 0;if(r.status&&(w&&!y?(r.status.fetchAborted=!0,r.status.fetchError=o.signal.reason,_&&(r.status.fetchAbortIgnored=!0)):r.status.fetchResolved=!0),w&&!_&&!y)return l(o.signal.reason);let R=h;return this.#s[s]===h&&(g===void 0?R.__staleWhileFetching?this.#s[s]=R.__staleWhileFetching:this.#k(e,"fetch"):(r.status&&(r.status.fetchUpdated=!0),this.set(e,g,c.options))),g},u=g=>(r.status&&(r.status.fetchRejected=!0,r.status.fetchError=g),l(g)),l=g=>{let{aborted:y}=o.signal,w=y&&r.allowStaleOnFetchAbort,_=w||r.allowStaleOnFetchRejection,R=_||r.noDeleteOnFetchRejection,x=h;if(this.#s[s]===h&&(!R||x.__staleWhileFetching===void 0?this.#k(e,"fetch"):w||(this.#s[s]=x.__staleWhileFetching)),_)return r.status&&x.__staleWhileFetching!==void 0&&(r.status.returnedStale=!0),x.__staleWhileFetching;if(x.__returned===x)throw g},d=(g,y)=>{let w=this.#u?.(e,i,c);w&&w instanceof Promise&&w.then(_=>g(_===void 0?void 0:_),y),o.signal.addEventListener("abort",()=>{(!r.ignoreFetchAbort||r.allowStaleOnFetchAbort)&&(g(void 0),r.allowStaleOnFetchAbort&&(g=_=>f(_,!0)))})};r.status&&(r.status.fetchDispatched=!0);let h=new Promise(d).then(f,u),b=Object.assign(h,{__abortController:o,__staleWhileFetching:i,__returned:void 0});return s===void 0?(this.set(e,b,{...c.options,status:void 0}),s=this.#c.get(e)):this.#s[s]=b,b}#i(e){if(!this.#S)return!1;let s=e;return!!s&&s instanceof Promise&&s.hasOwnProperty("__staleWhileFetching")&&s.__abortController instanceof _c}async fetch(e,s={}){let{allowStale:r=this.allowStale,updateAgeOnGet:n=this.updateAgeOnGet,noDeleteOnStaleGet:i=this.noDeleteOnStaleGet,ttl:o=this.ttl,noDisposeOnSet:a=this.noDisposeOnSet,size:c=0,sizeCalculation:f=this.sizeCalculation,noUpdateTTL:u=this.noUpdateTTL,noDeleteOnFetchRejection:l=this.noDeleteOnFetchRejection,allowStaleOnFetchRejection:d=this.allowStaleOnFetchRejection,ignoreFetchAbort:h=this.ignoreFetchAbort,allowStaleOnFetchAbort:b=this.allowStaleOnFetchAbort,context:g,forceRefresh:y=!1,status:w,signal:_}=s;if(!this.#S)return w&&(w.fetch="get"),this.get(e,{allowStale:r,updateAgeOnGet:n,noDeleteOnStaleGet:i,status:w});let R={allowStale:r,updateAgeOnGet:n,noDeleteOnStaleGet:i,ttl:o,noDisposeOnSet:a,size:c,sizeCalculation:f,noUpdateTTL:u,noDeleteOnFetchRejection:l,allowStaleOnFetchRejection:d,allowStaleOnFetchAbort:b,ignoreFetchAbort:h,status:w,signal:_},x=this.#c.get(e);if(x===void 0){w&&(w.fetch="miss");let S=this.#N(e,x,R,g);return S.__returned=S}else{let S=this.#s[x];if(this.#i(S)){let O=r&&S.__staleWhileFetching!==void 0;return w&&(w.fetch="inflight",O&&(w.returnedStale=!0)),O?S.__staleWhileFetching:S.__returned=S}let P=this.#y(x);if(!y&&!P)return w&&(w.fetch="hit"),this.#v(x),n&&this.#P(x),w&&this.#T(w,x),S;let H=this.#N(e,x,R,g),U=H.__staleWhileFetching!==void 0&&r;return w&&(w.fetch=P?"stale":"refresh",U&&P&&(w.returnedStale=!0)),U?H.__staleWhileFetching:H.__returned=H}}async forceFetch(e,s={}){let r=await this.fetch(e,s);if(r===void 0)throw new Error("fetch() returned undefined");return r}memo(e,s={}){let r=this.#p;if(!r)throw new Error("no memoMethod provided to constructor");let{context:n,forceRefresh:i,...o}=s,a=this.get(e,o);if(!i&&a!==void 0)return a;let c=r(e,a,{options:o,context:n});return this.set(e,c,o),c}get(e,s={}){let{allowStale:r=this.allowStale,updateAgeOnGet:n=this.updateAgeOnGet,noDeleteOnStaleGet:i=this.noDeleteOnStaleGet,status:o}=s,a=this.#c.get(e);if(a!==void 0){let c=this.#s[a],f=this.#i(c);return o&&this.#T(o,a),this.#y(a)?(o&&(o.get="stale"),f?(o&&r&&c.__staleWhileFetching!==void 0&&(o.returnedStale=!0),r?c.__staleWhileFetching:void 0):(i||this.#k(e,"expire"),o&&r&&(o.returnedStale=!0),r?c:void 0)):(o&&(o.get="hit"),f?c.__staleWhileFetching:(this.#v(a),n&&this.#P(a),c))}else o&&(o.get="miss")}#F(e,s){this.#g[s]=e,this.#h[e]=s}#v(e){e!==this.#f&&(e===this.#l?this.#l=this.#h[e]:this.#F(this.#g[e],this.#h[e]),this.#F(this.#f,e),this.#f=e)}delete(e){return this.#k(e,"delete")}#k(e,s){let r=!1;if(this.#a!==0){let n=this.#c.get(e);if(n!==void 0)if(r=!0,this.#a===1)this.#M(s);else{this.#C(n);let i=this.#s[n];if(this.#i(i)?i.__abortController.abort(new Error("deleted")):(this.#A||this.#m)&&(this.#A&&this.#r?.(i,e,s),this.#m&&this.#d?.push([i,e,s])),this.#c.delete(e),this.#o[n]=void 0,this.#s[n]=void 0,n===this.#f)this.#f=this.#g[n];else if(n===this.#l)this.#l=this.#h[n];else{let o=this.#g[n];this.#h[o]=this.#h[n];let a=this.#h[n];this.#g[a]=this.#g[n]}this.#a--,this.#w.push(n)}}if(this.#m&&this.#d?.length){let n=this.#d,i;for(;i=n?.shift();)this.#n?.(...i)}return r}clear(){return this.#M("delete")}#M(e){for(let s of this.#B({allowStale:!0})){let r=this.#s[s];if(this.#i(r))r.__abortController.abort(new Error("deleted"));else{let n=this.#o[s];this.#A&&this.#r?.(r,n,e),this.#m&&this.#d?.push([r,n,e])}}if(this.#c.clear(),this.#s.fill(void 0),this.#o.fill(void 0),this.#b&&this.#_&&(this.#b.fill(0),this.#_.fill(0)),this.#E&&this.#E.fill(0),this.#l=0,this.#f=0,this.#w.length=0,this.#x=0,this.#a=0,this.#m&&this.#d){let s=this.#d,r;for(;r=s?.shift();)this.#n?.(...r)}}};var oa=class t{constructor(e){this._stats={cache:{reads:0,hits:0,writes:0},db:{reads:0,hits:0,writes:0}},this.db=e.db,this.cacheSize=e.cacheSize??0,this.valueEncoding=e.valueEncoding??zs.String,this.checkpoints=[],this.cacheSize>0&&(this._cache=new ln({max:this.cacheSize,updateAgeOnGet:!0}))}setCheckpoints(e){this.checkpoints=[];for(let s=0;s<e.length;s++)this.checkpoints.push({root:e[s].root,keyValueMap:new Map(e[s].keyValueMap)})}hasCheckpoints(){return this.checkpoints.length>0}checkpoint(e){this.checkpoints.push({keyValueMap:new Map,root:e})}async commit(){let{keyValueMap:e}=this.checkpoints.pop();if(this.hasCheckpoints()){let s=this.checkpoints[this.checkpoints.length-1].keyValueMap;for(let[r,n]of e.entries())s.set(r,n)}else{let s=[];for(let[r,n]of e.entries())n===void 0?s.push({type:"del",key:wt(r)}):s.push({type:"put",key:wt(r),value:n});await this.batch(s)}}async revert(){let{root:e}=this.checkpoints.pop();return e}async get(e){let s=Ae(e);if(this.hasCheckpoints()){for(let i=this.checkpoints.length-1;i>=0;i--)if(this.checkpoints[i].keyValueMap.has(s))return this.checkpoints[i].keyValueMap.get(s)}if(this._cache!==void 0){let i=this._cache.get(s);if(this._stats.cache.reads+=1,i!==void 0)return this._stats.cache.hits+=1,i}let r=await this.db.get(s,{keyEncoding:Lr.String,valueEncoding:this.valueEncoding});this._stats.db.reads+=1,r!==void 0&&(this._stats.db.hits+=1);let n=r!==void 0?r instanceof Uint8Array?r:wt(r):void 0;return this._cache?.set(s,n),this.hasCheckpoints()&&this.checkpoints[this.checkpoints.length-1].keyValueMap.set(s,n),n}async put(e,s){let r=Ae(e);if(this.hasCheckpoints())this.checkpoints[this.checkpoints.length-1].keyValueMap.set(r,s);else{let n=this.valueEncoding===zs.Bytes?s:Ae(s);await this.db.put(r,n,{keyEncoding:Lr.String,valueEncoding:this.valueEncoding}),this._stats.db.writes+=1,this._cache!==void 0&&(this._cache.set(r,s),this._stats.cache.writes+=1)}}async del(e){let s=Ae(e);this.hasCheckpoints()?this.checkpoints[this.checkpoints.length-1].keyValueMap.set(s,void 0):(await this.db.del(s,{keyEncoding:Lr.String}),this._stats.db.writes+=1,this._cache!==void 0&&(this._cache.set(s,void 0),this._stats.cache.writes+=1))}async batch(e){if(this.hasCheckpoints())for(let s of e)s.type==="put"?await this.put(s.key,s.value):s.type==="del"&&await this.del(s.key);else{let s=e.map(r=>{let n={key:Ae(r.key),value:r.type==="put"?r.value:void 0,type:r.type,opts:{...r.opts,valueEncoding:this.valueEncoding}};return this._stats.db.writes+=1,r.type==="put"&&this.valueEncoding===zs.String&&(n.value=Ae(n.value)),n});await this.db.batch(s)}}stats(e=!0){let s={...this._stats,size:this._cache?.size??0};return e&&(this._stats={cache:{reads:0,hits:0,writes:0},db:{reads:0,hits:0,writes:0}}),s}shallowCopy(){return new t({db:this.db,cacheSize:this.cacheSize,valueEncoding:this.valueEncoding})}open(){return Promise.resolve()}};var Rm=Ft(zt(),1);var Qe=class t{constructor(){this._branches=new Array(16).fill(null),this._value=null}static fromArray(e){let s=new t;return s._branches=e.slice(0,16),s._value=e[16],s}value(e){return e!==void 0&&(this._value=e),this._value&&this._value.length>0?this._value:null}setBranch(e,s){this._branches[e]=s}raw(){return[...this._branches,this._value]}serialize(){return fe.encode(this.raw())}getBranch(e){let s=this._branches[e];return s!==null&&s.length>0?s:null}getChildren(){let e=[];for(let s=0;s<16;s++){let r=this._branches[s];r!==null&&r.length>0&&e.push([s,r])}return e}};function vm(t,e){return t.length%2?t.unshift(1):(t.unshift(0),t.unshift(0)),e&&(t[0]+=2),t}function Lm(t){return t[0]%2?t=t.slice(1):t=t.slice(2),t}function Om(t){return t[0]>1}function Nr(t){let e=[];for(let s=0;s<t.length;s++){let r=s*2;e[r]=t[s]>>4,++r,e[r]=t[s]%16}return e}function ao(t){let e=new Uint8Array(t.length/2);for(let s=0;s<e.length;s++){let r=s*2;e[s]=(t[r]<<4)+t[++r]}return e}function du(t,e){let s=0;for(;t[s]===e[s]&&t.length>s;)s++;return s}var co=class{constructor(e,s,r){this._nibbles=e,this._value=s,this._isLeaf=r}static decodeKey(e){return Lm(e)}encodedKey(){return vm(this._nibbles.slice(0),this._isLeaf)}key(e){return e!==void 0&&(this._nibbles=e),this._nibbles.slice(0)}keyLength(){return this._nibbles.length}value(e){return e!==void 0&&(this._value=e),this._value}raw(){return[ao(this.encodedKey()),this._value]}serialize(){return fe.encode(this.raw())}};var _t=class extends co{constructor(e,s){super(e,s,!1)}raw(){return super.raw()}};var Tt=class extends co{constructor(e,s){super(e,s,!0)}raw(){return super.raw()}};function uu(t){if(t.length===17)return Qe.fromArray(t);if(t.length===2){let e=Nr(t[0]);return Om(e)?new Tt(Tt.decodeKey(e),t[1]):new _t(_t.decodeKey(e),t[1])}else throw p("Invalid node")}function fi(t){return Array.isArray(t)&&!(t instanceof Uint8Array)}function Nm(t){let e=fe.decode(Uint8Array.from(t));if(!fi(e))throw p("Invalid node");return uu(e)}var ai=Cs("__root__");async function*Bc(t,e=[],s=async(i,o)=>{},r=async(i,o)=>!0,n=new Set){if(!Y(t,this.EMPTY_TRIE_ROOT))try{let i=I(t);if(n.has(i))return;let o=await this.lookupNode(t);if(n.add(i),await s(o,e),await r(o,e)&&(yield{node:o,currentKey:e}),o instanceof Qe)for(let[a,c]of o.getChildren()){let f=[...e,a],u=c instanceof Uint8Array?c:this.hash(fe.encode(c));yield*Bc.call(this,u,f,s,r,n)}else if(o instanceof _t){let a=o.value(),c=[...e,...o._nibbles];yield*Bc.call(this,a,c,s,r,n)}}catch(i){if(i.message!=="Missing node in DB")throw i}}var kc=class t{constructor(e,s,r){this.onNode=e,this.taskExecutor=new wc(r),this.trie=s,this._resolvePromise=()=>{},this._rejectPromise=()=>{}}static async newWalk(e,s,r,n){await new t(e,s,n??500)._startWalk(r)}async _startWalk(e){return new Promise((s,r)=>{this._resolvePromise=s,this._rejectPromise=r,this.trie.lookupNode(e).then(n=>{this._processNode(e,n,[])}).catch(n=>{this._rejectPromise(n)})})}allChildren(e,s=[]){if(e instanceof Tt)return;let r;if(e instanceof _t)r=[[e.key(),e.value()]];else if(e instanceof Qe)r=e.getChildren().map(([n,i])=>[[n],i]);else return;for(let[n,i]of r){let o=s.concat(n),a=o.length;this.pushNodeToQueue(i,o,a)}}pushNodeToQueue(e,s=[],r){let n=r??s.length;this.taskExecutor.executeOrQueue(n,i=>{this.trie.lookupNode(e).then(o=>{i(),this._processNode(e,o,s)}).catch(o=>{this._rejectPromise(o)})})}onlyBranchIndex(e,s=[],r,n){if(!(e instanceof Qe))throw p("Expected branch node");let i=e.getBranch(r);if(!i)throw p("Could not get branch of childIndex");let o=s.concat(r),a=n??o.length;this.pushNodeToQueue(i,o,a)}_processNode(e,s,r){this.onNode(e,s,r,this),this.taskExecutor.finished()&&this._resolvePromise()}};var Et=class t{constructor(e){if(this._opts={useKeyHashing:!1,useKeyHashingFunction:Me,keyPrefix:void 0,useRootPersistence:!1,useNodePruning:!1,cacheSize:0,valueEncoding:zs.String},this._lock=new sa,this._debug=(0,Rm.default)("mpt:#"),this.walkTrieIterable=Bc.bind(this),e?.valueEncoding!==void 0&&e.db===void 0)throw p("`valueEncoding` can only be set if a `db` is provided");e!==void 0&&(this._opts={...this._opts,...e},this._opts.useKeyHashingFunction=e.common?.customCrypto.keccak256??e.useKeyHashingFunction??Me);let s=e?.db!==void 0?e.valueEncoding??zs.String:zs.Bytes;this.DEBUG=us("ethjs"),this.debug=this.DEBUG?(r,n=[])=>{let i=this._debug;for(let o of n)i=i.extend(o);i(r)}:(...r)=>{},this.database(e?.db??new eo,s),this.EMPTY_TRIE_ROOT=this.hash(F0),this._hashLen=this.EMPTY_TRIE_ROOT.length,this._root=this.EMPTY_TRIE_ROOT,e?.root&&this.root(e.root),this.DEBUG&&this.debug(`Trie created:
    || Root: ${I(this.root())}
    || Secure: ${this._opts.useKeyHashing}
    || Persistent: ${this._opts.useRootPersistence}
    || Pruning: ${this._opts.useNodePruning}
    || CacheSize: ${this._opts.cacheSize}
    || ----------------`)}database(e,s){if(e!==void 0){if(e instanceof oa)throw p("Cannot pass in an instance of CheckpointDB");this._db=new oa({db:e,cacheSize:this._opts.cacheSize,valueEncoding:s})}return this._db}root(e){if(e!==void 0){if(e===null&&(e=this.EMPTY_TRIE_ROOT),this.DEBUG&&this.debug(`Setting root to ${I(e)}`),e.length!==this._hashLen)throw p(`Invalid root length. Roots are ${this._hashLen} bytes, got ${e.length} bytes`);this._root=e}return this._root}async checkRoot(e){try{return await this.lookupNode(e)!==null}catch(s){if(s.message==="Missing node in DB")return Y(e,this.EMPTY_TRIE_ROOT);throw s}}async get(e,s=!1){this.DEBUG&&this.debug(`Key: ${I(e)}`,["get"]);let{node:r,remaining:n}=await this.findPath(this.appliedKey(e),s),i=null;return r&&n.length===0&&(i=r.value()),this.DEBUG&&this.debug(`Value: ${i===null?"null":I(i)}`,["get"]),i}async put(e,s,r=!1){if(this.DEBUG&&this.debug(`Key: ${I(e)}`,["put"]),this.DEBUG&&this.debug(`Value: ${s===null?"null":I(s)}`,["put"]),this._opts.useRootPersistence&&Y(e,ai))throw p(`Attempted to set '${oc(ai)}' key but it is not allowed.`);if(s===null||s.length===0)return this.del(e);await this._lock.acquire();let n=r?e:this.appliedKey(e);if(Y(this.root(),this.EMPTY_TRIE_ROOT))await this._createInitialNode(n,s);else{let{remaining:i,stack:o}=await this.findPath(n),a=[];if(this._opts.useNodePruning){let c=await this.get(e);(c===null||!Y(c,s))&&(a=this._createPruneDeleteOps(o))}await this._updateNode(n,s,i,o),this._opts.useNodePruning&&await this._db.batch(a)}await this.persistRoot(),this._lock.release()}async del(e,s=!1){this.DEBUG&&this.debug(`Key: ${I(e)}`,["del"]),await this._lock.acquire();let r=s?e:this.appliedKey(e),{node:n,stack:i}=await this.findPath(r),o=n!==null&&(!(n instanceof Qe)||n.value()!==null),a=[];this._opts.useNodePruning&&o&&(a=this._createPruneDeleteOps(i)),o&&await this._deleteNode(r,i),this._opts.useNodePruning&&await this._db.batch(a),await this.persistRoot(),this._lock.release()}async findPath(e,s=!1,r={stack:[]}){let n=Nr(e),i=n.length,o=Array.from({length:i}),a=0;for(let d=0;d<r.stack.length-1;d++)o[d]=r.stack[d],a+=o[d]instanceof Qe?1:o[d].keyLength();this.DEBUG&&this.debug(`Target (${n.length}): [${n}]`,["find_path"]);let c=null,f=async(d,h,b,g)=>{if(o[a]=h,h instanceof Qe)if(a===i)c={node:h,remaining:[],stack:o};else{let y=n[a],w=h.getBranch(y);this.DEBUG&&this.debug(w===null?"NULL":`Branch ${y}: ${w instanceof Uint8Array?I(w):"raw"}`,["find_path","branch_node"]),w?(a++,g.onlyBranchIndex(h,b,y)):c={node:null,remaining:n.slice(a),stack:o}}else if(h instanceof Tt){let y=a;if(i-a>h.key().length){c={node:null,remaining:n.slice(y),stack:o};return}for(let w of h.key()){if(w!==n[a]){c={node:null,remaining:n.slice(y),stack:o};return}a++}c={node:h,remaining:[],stack:o}}else if(h instanceof _t){let y=a;this.DEBUG&&this.debug(`Extension key: [${h.key()}] vs expected [${n.slice(a,a+h.key().length)}]`,["find_path","extension_node"]);for(let w of h.key()){if(w!==n[a]){c={node:null,remaining:n.slice(y),stack:o};return}a++}g.allChildren(h,b)}},u=r.stack[r.stack.length-1],l=u!==void 0?this.hash(u.serialize()):this.root();try{this.DEBUG&&this.debug(`Walking trie from ${u===void 0?"ROOT":"NODE"}: ${I(l)}`,["find_path"]),await this.walkTrie(l,f)}catch(d){if(d.message!=="Missing node in DB"||s)throw d}return c===null&&(c={node:null,remaining:[],stack:o}),this.DEBUG&&this.debug(c.node!==null?`Target Node FOUND for ${Nr(e)}`:"Target Node NOT FOUND",["find_path"]),c.stack=c.stack.filter(d=>d!==void 0),this.DEBUG&&this.debug(`Result:
        || Node: ${c.node===null?"null":c.node.constructor.name}
        || Remaining: [${c.remaining}]
|| Stack: ${c.stack.map(d=>d.constructor.name).join(", ")}`,["find_path"]),c}async walkTrie(e,s){await kc.newWalk(s,this,e)}async walkAllNodes(e){for await(let{node:s,currentKey:r}of this.walkTrieIterable(this.root()))await e(s,r)}async walkAllValueNodes(e){for await(let{node:s,currentKey:r}of this.walkTrieIterable(this.root(),[],void 0,async n=>n instanceof Tt||n instanceof Qe&&n.value()!==null))await e(s,r)}async _createInitialNode(e,s){let n=new Tt(Nr(e),s).serialize();this.root(this.hash(n)),await this._db.put(this._getDbKey(this.root()),n),await this.persistRoot()}async lookupNode(e){if(fi(e)){let n=uu(e);return this.DEBUG&&this.debug(`${n.constructor.name}`,["lookup_node","raw_node"]),n}this.DEBUG&&this.debug(`${I(e)}`,["lookup_node","by_hash"]);let s=await this._db.get(this._getDbKey(e))??null;if(s===null)throw p("Missing node in DB");let r=Nm(s);return this.DEBUG&&this.debug(`${r.constructor.name} found in DB`,["lookup_node","by_hash"]),r}_isMatchingLeafUpdate(e,s,r,n){if(!(e instanceof Tt)||n.length!==0)return!1;let i=0;for(let o of s)i+=o instanceof Qe?1:o.key().length;return du(e.key(),r.slice(i))===e.key().length}async _updateNode(e,s,r,n){let i=[],o=n.pop();if(!o)throw p("Stack underflow");let a=Nr(e);if(this._isMatchingLeafUpdate(o,n,a,r))o.value(s),n.push(o);else if(o instanceof Qe)n.push(o),r.length!==0?(r.shift(),n.push(new Tt(r,s))):o.value(s);else{let f=o.key(),u=du(f,r),l=new Qe;if(u!==0){let d=new _t(o.key().slice(0,u),s);n.push(d),f.splice(0,u),r.splice(0,u)}if(n.push(l),f.length!==0){let d=f.shift();if(f.length!==0||o instanceof Tt){o.key(f);let h=this._formatNode(o,!1,i);l.setBranch(d,h)}else this._formatNode(o,!1,i,!0),l.setBranch(d,o.value())}else l.value(o.value());r.length!==0?(r.shift(),n.push(new Tt(r,s))):l.value(s)}await this.saveStack(a,n,i)}async _deleteNode(e,s){let r=(f,u,l,d,h)=>{if(d==null||d instanceof Qe){if(d instanceof Qe&&h.push(d),l instanceof Qe){let y=new _t([u],new Uint8Array);h.push(y),f.push(u)}else{let y=l.key();return y.unshift(u),l.key(y.slice(0)),h.push(l),f.concat(y)}return h.push(l),f}if(!(d instanceof _t))throw p("Expected extension node");let g=d.key();if(l instanceof Qe)g.push(u),f.push(u),d.key(g),h.push(d);else{let y=l.key();y.unshift(u);let w=g.concat(y);return l.key(w),h.push(l),f.concat(y)}return h.push(l),f},n=s.pop();if(n===void 0)throw p("missing last node");let i=s.pop(),o=[],a=Nr(e);if(i===void 0){this.root(this.EMPTY_TRIE_ROOT);return}if(n instanceof Qe)n.value(null);else{if(!(i instanceof Qe))throw p("Expected branch node");let f=n.key();a.splice(a.length-f.length),this._formatNode(n,!1,o,!0),i.setBranch(a.pop(),null),n=i,i=s.pop()}let c=n.getChildren();if(c.length===0){let f=n.value();if(f!==null){let u=new Tt([],f);i instanceof _t?(u.key(i.key()),s.push(u)):(i instanceof Qe&&s.push(i),s.push(u)),await this.saveStack(a,s,o);return}if(i===void 0||i instanceof _t){this.root(this.EMPTY_TRIE_ROOT);return}if(!(i instanceof Qe))throw p("Expected branch node");i.setBranch(a.pop(),null),s.push(i),await this.saveStack(a,s,o);return}if(c.length===1){let f=c[0][1],u=c[0][0];if(this._opts.useNodePruning){let d=fi(f)?this.hash(fe.encode(f)):f;o.push({type:"del",key:this._getDbKey(d)})}let l=await this.lookupNode(f);a=r(a,u,l,i,s),await this.saveStack(a,s,o)}else i&&s.push(i),s.push(n),await this.saveStack(a,s,o)}async saveStack(e,s,r){let n;for(;s.length>0;){let i=s.pop();if(i===void 0)throw p("saveStack: missing node");if((i instanceof Tt||i instanceof _t)&&e.splice(e.length-i.key().length),i instanceof _t&&n!==void 0&&i.value(n),i instanceof Qe&&n!==void 0){let o=e.pop();i.setBranch(o,n)}n=this._formatNode(i,s.length===0,r)}n!==void 0&&this.root(n),await this._db.batch(r),await this.persistRoot()}_formatNode(e,s,r,n=!1){let i=e.serialize();if(i.length>=32||s){let o=this.hash(i),a=this._getDbKey(o);return n?this._opts.useNodePruning&&r.push({type:"del",key:a}):r.push({type:"put",key:a,value:i}),o}return e.raw()}async batch(e,s){for(let r of e)if(r.type==="put"){if(r.value===null||r.value===void 0)throw p("Invalid batch db operation");await this.put(r.key,r.value,s)}else r.type==="del"&&await this.del(r.key,s);await this.persistRoot()}async verifyPrunedIntegrity(){let e=[Ae(this.root()),Ae(this.appliedKey(ai))];for(let s of this._db.db._database.keys()){if(e.includes(s))continue;let r=!1;try{await this.walkTrie(this.root(),async(n,i,o,a)=>{if(!r){if(i instanceof Qe){for(let c of i._branches)if(c!==null&&Ae(fi(c)?a.trie.appliedKey(fe.encode(c)):c)===s){r=!0;return}a.allChildren(i,o)}if(i instanceof _t){if(!fi(i.value())&&Ae(i.value())===s){r=!0;return}a.allChildren(i,o)}}})}catch{return!1}if(!r)return!1}return!0}shallowCopy(e=!0,s){let r=new t({...this._opts,db:this._db.db.shallowCopy(),root:this.root(),cacheSize:0,...s??{}});return e&&this.hasCheckpoints()&&r._db.setCheckpoints(this._db.checkpoints),r}async persistRoot(){this._opts.useRootPersistence&&(this.DEBUG&&this.debug(`Persisting root: 
|| RootHash: ${I(this.root())}
|| RootKey: ${I(this.appliedKey(ai))}`,["persist_root"]),await this._db.put(this._getDbKey(this.appliedKey(ai)),this.root()))}async _findDbNodes(e){let s=async(r,n,i,o)=>{fi(r)?n!==null&&o.allChildren(n,i):e(r,n,i,o)};await this.walkTrie(this.root(),s)}_getDbKey(e){return this._opts.keyPrefix?ge(this._opts.keyPrefix,e):e}_createPruneDeleteOps(e){return e.map(s=>{let r=this.hash(s.serialize());return{type:"del",key:this._getDbKey(r),opts:{keyEncoding:Lr.Bytes}}})}appliedKey(e){return this._opts.useKeyHashing?this.hash(e):e}hash(e){return Uint8Array.from(this._opts.useKeyHashingFunction.call(void 0,e))}hasCheckpoints(){return this._db.hasCheckpoints()}checkpoint(){this.DEBUG&&this.debug(`${I(this.root())}`,["checkpoint"]),this._db.checkpoint(this.root())}async commit(){if(!this.hasCheckpoints())throw p("trying to commit when not checkpointed");this.DEBUG&&this.debug(`${I(this.root())}`,["commit"]),await this._lock.acquire(),await this._db.commit(),await this.persistRoot(),this._lock.release()}async revert(){if(!this.hasCheckpoints())throw p("trying to revert when not checkpointed");this.DEBUG&&this.debug(`${I(this.root())}`,["revert","before"]),await this._lock.acquire(),this.root(await this._db.revert()),await this.persistRoot(),this._lock.release(),this.DEBUG&&this.debug(`${I(this.root())}`,["revert","after"])}flushCheckpoints(){this.DEBUG&&this.debug(`Deleting ${this._db.checkpoints.length} checkpoints.`,["flush_checkpoints"]),this._db.checkpoints=[]}async getValueMap(e=m,s){let r=s===void 0,n=0,i={},o=null;return await this.walkAllValueNodes(async(a,c)=>{if(a instanceof Tt){let f=ao(c.concat(a.key()));if(!r)if(G(f)>=e)r=!0;else return;s===void 0||n<s?(i[I(f)]=I(a._value),n++):n===s&&(o=I(f))}}),{values:i,nextKey:o}}};var ot={EIP155ReplayProtection:155,EIP1559FeeMarket:1559,EIP2718TypedTransaction:2718,EIP2930AccessLists:2930,EIP7702EOACode:7702};function f2(t){if(t.length===0)return!0;let e=t[0];return!!Array.isArray(e)}function hn(t){return!f2(t)}var Ze={Legacy:0,AccessListEIP2930:1,FeeMarketEIP1559:2,BlobEIP4844:3,EOACodeEIP7702:4};function Rr(t){return t.type===Ze.BlobEIP4844}function Um(t){return Number(G(he(t.type)))===Ze.Legacy}function Dm(t){return Number(G(he(t.type)))===Ze.AccessListEIP2930}function Fm(t){return Number(G(he(t.type)))===Ze.FeeMarketEIP1559}function Mm(t){return Number(G(he(t.type)))===Ze.BlobEIP4844}function Hm(t){return Number(G(he(t.type)))===Ze.EOACodeEIP7702}var aa={1:{txGas:21e3,txCreationGas:32e3,txDataZeroGas:4,txDataNonZeroGas:68,accessListStorageKeyGas:0,accessListAddressGas:0},1679:{txDataNonZeroGas:16},2930:{accessListStorageKeyGas:1900,accessListAddressGas:2400},3860:{initCodeWordGas:2,maxInitCodeSize:49152},4844:{blobCommitmentVersionKzg:1,blobGasPerBlob:131072,maxBlobGasPerBlock:786432},7594:{maxBlobsPerTx:6},7623:{totalCostFloorPerToken:10},2780:{txGas:12e3,txValueCost:6e3,transferLogCost:1756,txRecipientAccessGas:3e3},7981:{accessListStorageKeyGas:3e3,accessListAddressGas:3e3},7702:{perAuthBaseGas:12500,perEmptyAccountCost:25e3},7691:{maxBlobGasPerBlock:1179648},7825:{maxTransactionGasLimit:16777216},7954:{maxInitCodeSize:131072},7976:{totalCostFloorPerToken:16},8037:{perAuthBaseGas:7816,perEmptyAccountCost:0,accountWriteGas:8e3,txCreationGas:11e3},8038:{accessListStorageKeyGas:2e3,accessListAddressGas:2900,accountWriteGas:9e3,txCreationGas:12e3}};function lu(t){return t?.copy()??new es({chain:$t})}function fo(t){return se(`0x${t.toString(16).padStart(2,"0")}`)}function Gr(t){let e=["nonce","gasPrice","gasLimit","to","value","data","v","r","s","type","baseFee","maxFeePerGas","maxPriorityFeePerGas","maxFeePerBlobGas","chainId"];for(let[s,r]of Object.entries(t))if(e.includes(s)&&Array.isArray(r))throw p(`${s} cannot be an array`)}function d2(t,e){let s=t.param("maxInitCodeSize");if(s&&BigInt(e)>s)throw p(`the initcode size of this transaction is too large: it is ${e} while the max is ${t.param("maxInitCodeSize")}`)}function hs(t,e=256,s=!1){for(let[r,n]of Object.entries(t))switch(e){case 64:if(s){if(n!==void 0&&n>=Pr)throw p(`${r} cannot equal or exceed MAX_UINT64 (2^64-1), given ${n}`)}else if(n!==void 0&&n>Pr)throw p(`${r} cannot exceed MAX_UINT64 (2^64-1), given ${n}`);break;case 256:if(s){if(n!==void 0&&n>=kt)throw p(`${r} cannot equal or exceed MAX_INTEGER (2^256-1), given ${n}`)}else if(n!==void 0&&n>kt)throw p(`${r} cannot exceed MAX_INTEGER (2^256-1), given ${n}`);break;default:throw p("unimplemented bits value")}}function ar(t,e,s={}){t.common=lu(s.common),t.common.updateParams(s.params??aa),Gr(e);let{nonce:r,gasLimit:n,to:i,value:o,data:a,v:c,r:f,s:u}=e;t.txOptions=s;let l=he(i===""?"0x":i);t.to=l.length>0?new ve(l):void 0;let d=he(c),h=he(f),b=he(u);if(t.nonce=G(he(r)),t.gasLimit=G(he(n)),t.to=l.length>0?new ve(l):void 0,t.value=G(he(o)),t.data=he(a===""?"0x":a),t.v=d.length>0?G(d):void 0,t.r=h.length>0?G(h):void 0,t.s=b.length>0?G(b):void 0,hs({value:t.value,r:t.r,s:t.s}),hs({gasLimit:t.gasLimit},64),hs({nonce:t.nonce},64,!0),t.common.isActivatedEIP(7825)&&!t.common.isActivatedEIP(8037)){let w=t.common.param("maxTransactionGasLimit");if(t.gasLimit>w)throw p(`Transaction gas limit ${t.gasLimit} exceeds the maximum allowed by EIP-7825 (${w})`)}let g=t.to===void 0||t.to===null,y=s.allowUnlimitedInitCodeSize??!1;g&&t.common.isActivatedEIP(3860)&&y===!1&&d2(t.common,t.data.length)}function cr(t){return{type:we(BigInt(t.type)),nonce:we(t.nonce),gasLimit:we(t.gasLimit),to:t.to!==void 0?t.to.toString():void 0,value:we(t.value),data:I(t.data),v:t.v!==void 0?we(t.v):void 0,r:t.r!==void 0?we(t.r):void 0,s:t.s!==void 0?we(t.s):void 0,chainId:we(t.common.chainId()),yParity:t.v===0n||t.v===1n?we(t.v):void 0}}function uo(t,e){let s=t.maxPriorityFeePerGas,r=t.maxFeePerGas-e,i=(s<r?s:r)+e;return t.gasLimit*i+t.value}function lo(t,e){if(e===void 0||e>t.maxFeePerGas)throw p("Tx cannot pay baseFee");let s=t.maxFeePerGas-e;return t.maxPriorityFeePerGas<s?t.maxPriorityFeePerGas:s}function u2(t,e){if(e!==void 0)return e;if(t.isSigned())try{return t.getSenderAddress()}catch{return}}function $m(t){try{return t.toCreationAddress()}catch{return!1}}function mu(t,e){if(!t.common.isActivatedEIP(2780))return m;if($m(t))return m;let s=u2(t,e);if(s!==void 0&&t.to!==void 0&&Y(t.to.bytes,s.bytes))return m;let r=t.common.param("txRecipientAccessGas");return t.value>m&&(r+=t.common.param("txValueCost")),r}function l2(t,e){let s=t.common.param("txGas");return t.common.isActivatedEIP(2780)?($m(t)&&(s+=t.common.param("txCreationGas")),s+mu(t,e)):s}function h2(t){let e=0n;if(t.common.isActivatedEIP(7976))e=BigInt(t.data.length)*4n;else for(let s=0;s<t.data.length;s++)e+=t.data[s]===0?1n:4n;if(t.common.isActivatedEIP(7981)&&t.supports(ot.EIP2930AccessLists)){let s=t.accessList,r=s.reduce((n,i)=>n+i[1].length,0);e+=BigInt((s.length*20+r*32)*4)}return e}function ho(t,e){return t.common.isActivatedEIP(7623)?l2(t,e)+t.common.param("totalCostFloorPerToken")*h2(t):m}function _s(t,e){let s=t.getIntrinsicGas();return t.common.isActivatedEIP(7623)?Xn(s,ho(t,e)):s}function Vm(t){if(!t.common.isActivatedEIP(8037)||!t.supports(ot.EIP7702EOACode))return m;let e=t.authorizationList;return BigInt(e.length)*t.common.param("perAuthBaseGas")}function Je(t,e){return`${e} (${t.errorStr()})`}function Tc(t){let{v:e,r:s,s:r}=t;return!(e===void 0||s===void 0||r===void 0)}function Sc(t){if(t.cache.dataFee&&t.cache.dataFee.hardfork===t.common.hardfork())return t.cache.dataFee.value;let e=t.common.param("txDataZeroGas"),s=t.common.param("txDataNonZeroGas"),r=m;for(let n=0;n<t.data.length;n++)t.data[n]===0?r+=e:r+=s;if((t.to===void 0||t.to===null)&&t.common.isActivatedEIP(3860)){let n=BigInt(Math.ceil(t.data.length/32)),i=t.common.param("initCodeWordGas")*n;r+=i}return Object.isFrozen(t)&&(t.cache.dataFee={value:r,hardfork:t.common.hardfork()}),r}function fr(t){let e=t.common.param("txGas"),s=t.getDataGas();e&&(s+=e);let r=!1;try{r=t.toCreationAddress()}catch{r=!1}if(t.common.gteHardfork("homestead")&&r){let n=t.common.param("txCreationGas");n&&(s+=n)}return s+=mu(t),s+=Vm(t),s}function mo(t){return t.to===void 0||t.to.bytes.length===0}function dr(t){var e;if(!t.isSigned()){let r=Je(t,"Cannot call hash method if transaction is not signed");throw p(r)}let s=t.common.customCrypto.keccak256??Me;return Object.isFrozen(t)?((e=t.cache).hash??(e.hash=s(t.serialize())),t.cache.hash):s(t.serialize())}function Ur(t){let{s:e}=t;if(t.common.gteHardfork("homestead")&&e!==void 0&&e>Yo){let s=Je(t,"Invalid Signature: s-values greater than secp256k1n/2 are considered invalid");throw p(s)}}function ur(t){if(t.cache.senderPubKey!==void 0)return t.cache.senderPubKey;let e=t.getMessageToVerifySignature(),{v:s,r,s:n}=t;Ur(t);try{let o=(t.common.customCrypto.ecrecover??on)(e,s,ie(r),ie(n),t.supports(ot.EIP155ReplayProtection)?t.common.chainId():void 0);return Object.isFrozen(t)&&(t.cache.senderPubKey=o),o}catch{let i=Je(t,"Invalid Signature");throw p(i)}}function Pc(t,e){if(e!==void 0&&e>t)throw p("Tx cannot pay baseFee");return e===void 0?t:t-e}function lr(t){let e=[];t.isSigned()&&!t.verifySignature()&&e.push("Invalid Signature");let s=t.getIntrinsicGas(),r=t.common.isActivatedEIP(7623)?ho(t):m,n=_s(t);if(n>t.gasLimit){let i=r>s?`calldata floor ${r} (intrinsic ${s})`:`intrinsic gas ${s}`;e.push(`gasLimit is too low. The gasLimit is lower than the minimum gas limit of ${n} (${i}), the gas limit is: ${t.gasLimit}`)}return e}function hr(t){return t.getValidationErrors().length===0}function mr(t){try{let e=t.getSenderPublicKey();return rt(e).length!==0}catch{return!1}}function pr(t){return new ve(ri(t.getSenderPublicKey()))}function gr(t,e,s=!0){if(e.length!==32){let l=Je(t,"Private key must be 32 bytes in length.");throw p(l)}let r=!1;t.type===Ze.Legacy&&t.common.gteHardfork("spuriousDragon")&&!t.supports(ot.EIP155ReplayProtection)&&(t.activeCapabilities.push(ot.EIP155ReplayProtection),r=!0);let n=t.getHashedMessageToSign(),o=(t.common.customCrypto?.ecsign??Ns.sign)(n,e,{extraEntropy:s,format:"recovered",prehash:!1}),{recovery:a,r:c,s:f}=Ns.Signature.fromBytes(o,"recovered");if(a===void 0)throw p("Invalid signature recovery");let u=t.addSignature(BigInt(a),c,f,!0);if(r){let l=t.activeCapabilities.indexOf(ot.EIP155ReplayProtection);l>-1&&t.activeCapabilities.splice(l,1)}return u}function br(t){let e="";try{e=t.isSigned()?I(t.hash()):"not available (unsigned)"}catch{e="error"}let s="";try{s=t.isSigned().toString()}catch{e="error"}let r="";try{r=t.common.hardfork()}catch{r="error"}let n=`tx type=${t.type} hash=${e} nonce=${t.nonce} value=${t.value} `;return n+=`signed=${s} hf=${r}`,n}function mn(t){return(t.common.customCrypto.keccak256??Me)(t.getMessageToSign())}function ms(t,e){return ge(fo(t.type),fe.encode(e??t.raw()))}function pn(t){let{v:e}=t;if(e!==void 0&&e!==m&&e!==le){let s=Je(t,"The y-parity of the transaction should either be 0 or 1");throw p(s)}}function pu(t){return t.map(([e,s])=>({address:I(Q(e,20)),storageKeys:s.map(r=>I(Q(r,32)))}))}function gn(t){return t.map(e=>[se(e.address),e.storageKeys.map(s=>se(s))])}function bn(t){return Sc(t)+m2(t)}function yn(t){if(t.cache.accessListJSON!==void 0)return t.cache.accessListJSON;let e=pu(t.accessList);if(Object.isFrozen(t)){for(let s of e)Object.freeze(s.storageKeys),Object.freeze(s);Object.freeze(e),t.cache.accessListJSON=e}return e}function m2(t){let{common:e,accessList:s}=t,r=e.param("accessListStorageKeyGas"),n=e.param("accessListAddressGas"),i=s.reduce((c,f)=>c+BigInt(f[1].length),0n),o=BigInt(s.length),a=o*n+i*r;if(e.isActivatedEIP(7981)){let c=o*20n+i*32n;a+=e.param("totalCostFloorPerToken")*c*4n}return a}function xn(t){let e=t.accessList;for(let s of e){if(s.length!==2)throw p("Invalid EIP-2930 transaction: access list item should have 2 elements");let[r,n]=s;if(r.length!==20)throw p("Invalid EIP-2930 transaction: address length should be 20 bytes");for(let i of n)if(i.length!==32)throw p("Invalid EIP-2930 transaction: storage slot length should be 32 bytes")}}var fa=class{constructor(e,s={}){this.type=Ze.FeeMarketEIP1559,this.cache={},this.activeCapabilities=[],ar(this,{...e,type:Ze.FeeMarketEIP1559},s);let{chainId:r,accessList:n,maxFeePerGas:i,maxPriorityFeePerGas:o}=e,a=n??[];if(r!==void 0&&G(he(r))!==this.common.chainId())throw p(`Common chain ID ${this.common.chainId} not matching the derived chain ID ${r}`);if(this.chainId=this.common.chainId(),!this.common.isActivatedEIP(1559))throw p("EIP-1559 not enabled on Common");if(this.activeCapabilities=this.activeCapabilities.concat([1559,2718,2930]),this.accessList=hn(a)?gn(a):a,xn(this),this.maxFeePerGas=G(he(i)),this.maxPriorityFeePerGas=G(he(o)),hs({maxFeePerGas:this.maxFeePerGas,maxPriorityFeePerGas:this.maxPriorityFeePerGas}),this.gasLimit*this.maxFeePerGas>kt){let f=Je(this,"gasLimit * maxFeePerGas cannot exceed MAX_INTEGER (2^256-1)");throw p(f)}if(this.maxFeePerGas<this.maxPriorityFeePerGas){let f=Je(this,"maxFeePerGas cannot be less than maxPriorityFeePerGas (The total must be the larger of the two)");throw p(f)}pn(this),Ur(this),(s?.freeze??!0)&&Object.freeze(this)}supports(e){return this.activeCapabilities.includes(e)}getDataGas(){return bn(this)}getEffectivePriorityFee(e){return lo(this,e)}getUpfrontCost(e=m){return uo(this,e)}getIntrinsicGas(){return fr(this)}getMinimumGasLimit(){return _s(this)}toCreationAddress(){return mo(this)}raw(){return[ie(this.chainId),ie(this.nonce),ie(this.maxPriorityFeePerGas),ie(this.maxFeePerGas),ie(this.gasLimit),this.to!==void 0?this.to.bytes:new Uint8Array(0),ie(this.value),this.data,this.accessList,this.v!==void 0?ie(this.v):new Uint8Array(0),this.r!==void 0?ie(this.r):new Uint8Array(0),this.s!==void 0?ie(this.s):new Uint8Array(0)]}serialize(){return ms(this)}getMessageToSign(){return ms(this,this.raw().slice(0,9))}getHashedMessageToSign(){return mn(this)}hash(){return dr(this)}getMessageToVerifySignature(){return this.getHashedMessageToSign()}getSenderPublicKey(){return ur(this)}addSignature(e,s,r){s=he(s),r=he(r);let n={...this.txOptions,common:this.common};return vc({chainId:this.chainId,nonce:this.nonce,maxPriorityFeePerGas:this.maxPriorityFeePerGas,maxFeePerGas:this.maxFeePerGas,gasLimit:this.gasLimit,to:this.to,value:this.value,data:this.data,accessList:this.accessList,v:e,r:G(s),s:G(r)},n)}toJSON(){let e=yn(this);return{...cr(this),chainId:we(this.chainId),maxPriorityFeePerGas:we(this.maxPriorityFeePerGas),maxFeePerGas:we(this.maxFeePerGas),accessList:e}}getValidationErrors(){return lr(this)}isValid(){return hr(this)}verifySignature(){return mr(this)}getSenderAddress(){return pr(this)}sign(e,s=!1){return gr(this,e,s)}isSigned(){let{v:e,r:s,s:r}=this;return!(e===void 0||s===void 0||r===void 0)}errorStr(){let e=br(this);return e+=` maxFeePerGas=${this.maxFeePerGas} maxPriorityFeePerGas=${this.maxPriorityFeePerGas}`,e}};function vc(t,e={}){return new fa(t,e)}var da=class{constructor(e,s={}){this.type=Ze.AccessListEIP2930,this.cache={},this.activeCapabilities=[],ar(this,{...e,type:Ze.AccessListEIP2930},s);let{chainId:r,accessList:n,gasPrice:i}=e,o=n??[];if(r!==void 0&&G(he(r))!==this.common.chainId())throw p(`Common chain ID ${this.common.chainId} not matching the derived chain ID ${r}`);if(this.chainId=this.common.chainId(),!this.common.isActivatedEIP(2930))throw p("EIP-2930 not enabled on Common");if(this.activeCapabilities=this.activeCapabilities.concat([2718,2930]),this.accessList=hn(o)?gn(o):o,xn(this),this.gasPrice=G(he(i)),hs({gasPrice:this.gasPrice}),this.gasPrice*this.gasLimit>kt){let c=Je(this,"gasLimit * gasPrice cannot exceed MAX_INTEGER");throw p(c)}pn(this),Ur(this),(s?.freeze??!0)&&Object.freeze(this)}supports(e){return this.activeCapabilities.includes(e)}getEffectivePriorityFee(e){return Pc(this.gasPrice,e)}getDataGas(){return bn(this)}getUpfrontCost(){return this.gasLimit*this.gasPrice+this.value}getIntrinsicGas(){return fr(this)}getMinimumGasLimit(){return _s(this)}toCreationAddress(){return mo(this)}raw(){return[ie(this.chainId),ie(this.nonce),ie(this.gasPrice),ie(this.gasLimit),this.to!==void 0?this.to.bytes:new Uint8Array(0),ie(this.value),this.data,this.accessList,this.v!==void 0?ie(this.v):new Uint8Array(0),this.r!==void 0?ie(this.r):new Uint8Array(0),this.s!==void 0?ie(this.s):new Uint8Array(0)]}serialize(){return ms(this)}getMessageToSign(){return ms(this,this.raw().slice(0,8))}getHashedMessageToSign(){return mn(this)}hash(){return dr(this)}getMessageToVerifySignature(){return this.getHashedMessageToSign()}getSenderPublicKey(){return ur(this)}addSignature(e,s,r){s=he(s),r=he(r);let n={...this.txOptions,common:this.common};return Lc({chainId:this.chainId,nonce:this.nonce,gasPrice:this.gasPrice,gasLimit:this.gasLimit,to:this.to,value:this.value,data:this.data,accessList:this.accessList,v:e,r:G(s),s:G(r)},n)}toJSON(){let e=yn(this);return{...cr(this),chainId:we(this.chainId),gasPrice:we(this.gasPrice),accessList:e}}getValidationErrors(){return lr(this)}isValid(){return hr(this)}verifySignature(){return mr(this)}getSenderAddress(){return pr(this)}sign(e,s=!1){return gr(this,e,s)}isSigned(){return Tc(this)}errorStr(){let e=br(this);return e+=` gasPrice=${this.gasPrice} accessListCount=${this.accessList?.length??0}`,e}};function Lc(t,e={}){return new da(t,e)}var wn={EIP4844:0,EIP7594:1},En=class{constructor(e,s={}){this.type=Ze.BlobEIP4844,this.cache={},this.activeCapabilities=[];let r=lu(s.common),n=e.networkWrapperVersion!==void 0?or(he(e.networkWrapperVersion)):void 0;if(n!==void 0)switch(n){case wn.EIP7594:if(!r.isActivatedEIP(7594))throw p("EIP-7594 not enabled on Common for EIP-7594 network wrapper version");break;case wn.EIP4844:if(r.isActivatedEIP(7594))throw p("EIP-7594 is active on Common for EIP-4844 network wrapper version");break;default:throw p(`Invalid networkWrapperVersion=${n}`)}ar(this,{...e,type:Ze.BlobEIP4844},s);let{chainId:i,accessList:o,maxFeePerGas:a,maxPriorityFeePerGas:c,maxFeePerBlobGas:f}=e,u=o??[];if(i!==void 0&&G(he(i))!==this.common.chainId())throw p(`Common chain ID ${this.common.chainId} not matching the derived chain ID ${i}`);if(this.chainId=this.common.chainId(),!this.common.isActivatedEIP(1559))throw p("EIP-1559 not enabled on Common");if(!this.common.isActivatedEIP(4844))throw p("EIP-4844 not enabled on Common");if(this.activeCapabilities=this.activeCapabilities.concat([1559,2718,2930]),this.accessList=hn(u)?gn(u):u,xn(this),this.maxFeePerGas=G(he(a)),this.maxPriorityFeePerGas=G(he(c)),hs({maxFeePerGas:this.maxFeePerGas,maxPriorityFeePerGas:this.maxPriorityFeePerGas}),Gr(e),this.gasLimit*this.maxFeePerGas>kt){let h=Je(this,"gasLimit * maxFeePerGas cannot exceed MAX_INTEGER (2^256-1)");throw p(h)}if(this.maxFeePerGas<this.maxPriorityFeePerGas){let h=Je(this,"maxFeePerGas cannot be less than maxPriorityFeePerGas (The total must be the larger of the two)");throw p(h)}this.maxFeePerBlobGas=G(he((f??"")===""?"0x":f)),hs({maxFeePerBlobGas:this.maxFeePerBlobGas}),this.blobVersionedHashes=(e.blobVersionedHashes??[]).map(h=>_e(h,be.PrefixedHexString)),pn(this),Ur(this);for(let h of this.blobVersionedHashes){if(h.length!==66){let b=Je(this,"versioned hash is invalid length");throw p(b)}if(BigInt(parseInt(h.slice(2,4)))!==this.common.param("blobCommitmentVersionKzg")){let b=Je(this,"versioned hash does not start with KZG commitment version");throw p(b)}}let l=this.common.param("maxBlobGasPerBlock")/this.common.param("blobGasPerBlob");if(this.blobVersionedHashes.length>l){let h=Je(this,`tx causes total blob gas of ${Number(this.common.param("blobGasPerBlob"))*this.blobVersionedHashes.length} to exceed maximum blob gas per block of ${this.common.param("maxBlobGasPerBlock")}`);throw p(h)}if(this.common.isActivatedEIP(7594)){let h=this.common.param("maxBlobsPerTx");if(this.blobVersionedHashes.length>h){let b=Je(this,`${this.blobVersionedHashes.length} blobs exceeds max ${h} blobs per tx (EIP-7594)`);throw p(b)}}if(this.blobVersionedHashes.length===0){let h=Je(this,"tx should contain at least one blob");throw p(h)}if(this.to===void 0){let h=Je(this,'tx should have a "to" field and cannot be used to create contracts');throw p(h)}if(this.networkWrapperVersion=e.networkWrapperVersion!==void 0?or(he(e.networkWrapperVersion)):void 0,this.blobs=e.blobs?.map(h=>_e(h,be.PrefixedHexString)),this.networkWrapperVersion===void 0&&this.blobs!==void 0&&(this.common.isActivatedEIP(7594)?this.networkWrapperVersion=1:this.networkWrapperVersion=0),this.networkWrapperVersion!==void 0&&this.blobs===void 0){let h=Je(this,"tx is not allowed to be in network wrapper format if no blob list is provided");throw p(h)}if(this.kzgCommitments=e.kzgCommitments?.map(h=>_e(h,be.PrefixedHexString)),this.kzgProofs=e.kzgProofs?.map(h=>_e(h,be.PrefixedHexString)),this.blobs!==void 0){if(this.kzgCommitments===void 0){let h=Je(this,"kzgCommitments are mandatory if blobs are provided");throw p(h)}if(this.kzgProofs===void 0){let h=Je(this,"kzgProofs are mandatory if blobs are provided");throw p(h)}}(s?.freeze??!0)&&Object.freeze(this)}supports(e){return this.activeCapabilities.includes(e)}getEffectivePriorityFee(e){return lo(this,e)}getDataGas(){return bn(this)}getUpfrontCost(e=m){return uo(this,e)}toCreationAddress(){throw p("Blob4844Tx cannot create contracts")}getIntrinsicGas(){return fr(this)}getMinimumGasLimit(){return _s(this)}raw(){return[ie(this.chainId),ie(this.nonce),ie(this.maxPriorityFeePerGas),ie(this.maxFeePerGas),ie(this.gasLimit),this.to!==void 0?this.to.bytes:new Uint8Array(0),ie(this.value),this.data,this.accessList,ie(this.maxFeePerBlobGas),this.blobVersionedHashes.map(e=>se(e)),this.v!==void 0?ie(this.v):new Uint8Array(0),this.r!==void 0?ie(this.r):new Uint8Array(0),this.s!==void 0?ie(this.s):new Uint8Array(0)]}serialize(){return ms(this)}serializeNetworkWrapper(){if(this.networkWrapperVersion===void 0||this.blobs===void 0||this.kzgCommitments===void 0||this.kzgProofs===void 0)throw p("cannot serialize network wrapper without networkWrapperVersion, blobs, KZG commitments and KZG proofs provided");return this.networkWrapperVersion===wn.EIP4844?ms(this,[this.raw(),this.blobs,this.kzgCommitments,this.kzgProofs]):ms(this,[this.raw(),Qn(this.networkWrapperVersion),this.blobs,this.kzgCommitments,this.kzgProofs])}getMessageToSign(){return ms(this,this.raw().slice(0,11))}getHashedMessageToSign(){return mn(this)}hash(){return dr(this)}getMessageToVerifySignature(){return this.getHashedMessageToSign()}getSenderPublicKey(){return ur(this)}toJSON(){let e=yn(this);return{...cr(this),chainId:we(this.chainId),maxPriorityFeePerGas:we(this.maxPriorityFeePerGas),maxFeePerGas:we(this.maxFeePerGas),accessList:e,maxFeePerBlobGas:we(this.maxFeePerBlobGas),blobVersionedHashes:this.blobVersionedHashes}}addSignature(e,s,r){s=he(s),r=he(r);let n={...this.txOptions,common:this.common};return ua({chainId:this.chainId,nonce:this.nonce,maxPriorityFeePerGas:this.maxPriorityFeePerGas,maxFeePerGas:this.maxFeePerGas,gasLimit:this.gasLimit,to:this.to,value:this.value,data:this.data,accessList:this.accessList,v:e,r:G(s),s:G(r),maxFeePerBlobGas:this.maxFeePerBlobGas,networkWrapperVersion:this.networkWrapperVersion,blobVersionedHashes:this.blobVersionedHashes,blobs:this.blobs,kzgCommitments:this.kzgCommitments,kzgProofs:this.kzgProofs},n)}getValidationErrors(){return lr(this)}isValid(){return hr(this)}verifySignature(){return mr(this)}getSenderAddress(){return pr(this)}sign(e,s=!1){return gr(this,e,s)}isSigned(){let{v:e,r:s,s:r}=this;return!(e===void 0||s===void 0||r===void 0)}errorStr(){let e=br(this);return e+=` maxFeePerGas=${this.maxFeePerGas} maxPriorityFeePerGas=${this.maxPriorityFeePerGas}`,e}numBlobs(){return this.blobVersionedHashes.length}};function ua(t,e){if(e?.common?.customCrypto?.kzg===void 0)throw p("A common object with customCrypto.kzg initialized required to instantiate a 4844 blob tx");let s=e.common.customCrypto.kzg;if(t.blobsData!==void 0&&t.blobs!==void 0)throw p("cannot have both raw blobs data and encoded blobs in constructor");return(t.blobsData!==void 0||t.blobs!==void 0)&&(t.blobs??(t.blobs=mm(t.blobsData.reduce((r,n)=>r+n))),t.kzgCommitments??(t.kzgCommitments=pm(s,t.blobs)),t.blobVersionedHashes??(t.blobVersionedHashes=bm(t.kzgCommitments)),e.common.isActivatedEIP(7594)?t.kzgProofs??(t.kzgProofs=ym(s,t.blobs)):t.kzgProofs??(t.kzgProofs=gm(s,t.blobs,t.kzgCommitments))),new En(t,e)}function zm(t,e){if(e?.common?.customCrypto?.kzg===void 0)throw p("A common object with customCrypto.kzg initialized required to instantiate a 4844 blob tx");return ua({...t,networkWrapperVersion:void 0,blobs:void 0,kzgCommitments:void 0,kzgProofs:void 0},e)}function qm(t){let e=bn(t),s=BigInt(t.authorizationList.length*Number(t.common.param("perEmptyAccountCost")));return e+s}function Km(t){if(t.cache.authorityListJSON!==void 0)return t.cache.authorityListJSON;let e=t.authorizationList.map(s=>am(s));if(Object.isFrozen(t)){for(let s of e)Object.freeze(s);Object.freeze(e),t.cache.authorityListJSON=e}return e}function jm(t){let e=t.authorizationList;if(e.length===0)throw p("Invalid EIP-7702 transaction: authorization list is empty");for(let s of e){if(s.length!==6)throw p("Invalid EIP-7702 transaction: authorization list item should have 6 elements");for(let u of s)if(Array.isArray(u))throw p("Invalid EIP-7702 transaction: authority list element is a list, not bytes");let[r,n,i,o,a,c]=s;if(Jn({yParity:o,r:a,s:c,nonce:i,chainId:r}),n.length!==20)throw p("Invalid EIP-7702 transaction: address length should be 20 bytes");if(G(r)>kt)throw p("Invalid EIP-7702 transaction: chainId exceeds 2^256 - 1");if(G(i)>Pr)throw p("Invalid EIP-7702 transaction: nonce exceeds 2^64 - 1");if(G(o)>=BigInt(2**8))throw p("Invalid EIP-7702 transaction: yParity should be fit within 1 byte (0 - 255)");if(G(a)>kt)throw p("Invalid EIP-7702 transaction: r exceeds 2^256 - 1");if(G(c)>kt)throw p("Invalid EIP-7702 transaction: s exceeds 2^256 - 1")}}var la=class{constructor(e,s={}){this.type=Ze.EOACodeEIP7702,this.cache={},this.activeCapabilities=[],ar(this,{...e,type:Ze.EOACodeEIP7702},s);let{chainId:r,accessList:n,authorizationList:i,maxFeePerGas:o,maxPriorityFeePerGas:a}=e,c=n??[],f=i??[];if(r!==void 0&&G(he(r))!==this.common.chainId())throw p(`Common chain ID ${this.common.chainId} not matching the derived chain ID ${r}`);if(this.chainId=this.common.chainId(),!this.common.isActivatedEIP(7702))throw p("EIP-7702 not enabled on Common");if(this.activeCapabilities=this.activeCapabilities.concat([1559,2718,2930,7702]),this.accessList=hn(c)?gn(c):c,xn(this),this.authorizationList=im(f)?f.map(l=>tu(l)):f,jm(this),this.maxFeePerGas=G(he(o)),this.maxPriorityFeePerGas=G(he(a)),hs({maxFeePerGas:this.maxFeePerGas,maxPriorityFeePerGas:this.maxPriorityFeePerGas}),Gr(e),this.gasLimit*this.maxFeePerGas>kt){let l=Je(this,"gasLimit * maxFeePerGas cannot exceed MAX_INTEGER (2^256-1)");throw p(l)}if(this.maxFeePerGas<this.maxPriorityFeePerGas){let l=Je(this,"maxFeePerGas cannot be less than maxPriorityFeePerGas (The total must be the larger of the two)");throw p(l)}if(pn(this),Ur(this),this.to===void 0){let l=Je(this,'tx should have a "to" field and cannot be used to create contracts');throw p(l)}(s?.freeze??!0)&&Object.freeze(this)}supports(e){return this.activeCapabilities.includes(e)}getDataGas(){return qm(this)}getEffectivePriorityFee(e){return lo(this,e)}getUpfrontCost(e=m){return uo(this,e)}getIntrinsicGas(){return fr(this)}getMinimumGasLimit(){return _s(this)}toCreationAddress(){throw p("EOACode7702Tx cannot create contracts")}raw(){return[ie(this.chainId),ie(this.nonce),ie(this.maxPriorityFeePerGas),ie(this.maxFeePerGas),ie(this.gasLimit),this.to!==void 0?this.to.bytes:new Uint8Array(0),ie(this.value),this.data,this.accessList,this.authorizationList,this.v!==void 0?ie(this.v):new Uint8Array(0),this.r!==void 0?ie(this.r):new Uint8Array(0),this.s!==void 0?ie(this.s):new Uint8Array(0)]}serialize(){return ms(this)}getMessageToSign(){return ms(this,this.raw().slice(0,10))}getHashedMessageToSign(){return mn(this)}hash(){return dr(this)}getMessageToVerifySignature(){return this.getHashedMessageToSign()}getSenderPublicKey(){return ur(this)}addSignature(e,s,r){s=he(s),r=he(r);let n={...this.txOptions,common:this.common};return Oc({chainId:this.chainId,nonce:this.nonce,maxPriorityFeePerGas:this.maxPriorityFeePerGas,maxFeePerGas:this.maxFeePerGas,gasLimit:this.gasLimit,to:this.to,value:this.value,data:this.data,accessList:this.accessList,authorizationList:this.authorizationList,v:e,r:G(s),s:G(r)},n)}toJSON(){let e=yn(this),s=Km(this);return{...cr(this),chainId:we(this.chainId),maxPriorityFeePerGas:we(this.maxPriorityFeePerGas),maxFeePerGas:we(this.maxFeePerGas),accessList:e,authorizationList:s}}getValidationErrors(){return lr(this)}isValid(){return hr(this)}verifySignature(){return mr(this)}getSenderAddress(){return pr(this)}sign(e,s=!1){return gr(this,e,s)}isSigned(){let{v:e,r:s,s:r}=this;return!(e===void 0||s===void 0||r===void 0)}errorStr(){let e=br(this);return e+=` maxFeePerGas=${this.maxFeePerGas} maxPriorityFeePerGas=${this.maxPriorityFeePerGas}`,e}};function Oc(t,e={}){return new la(t,e)}function Wm(t,e){let s=Number(t),r=Number(e)*2;return s===r+35||s===r+36}function g2(t,e){let s,r=e!==void 0?Number(e):void 0;if(r!==void 0&&r<37&&r!==27&&r!==28)throw p(`Legacy txs need either v = 27/28 or v >= 37 (EIP-155 replay protection), got v = ${r}`);if(r!==void 0&&r!==0&&t.gteHardfork("spuriousDragon")&&r!==27&&r!==28){if(!Wm(BigInt(r),t.chainId()))throw p(`Incompatible EIP155-based V ${r} and chain id ${t.chainId()}. Pass a matching \`common\` option to createLegacyTx (or the relevant create*Tx factory).`);let n;(r-35)%2===0?n=35:n=36,s=BigInt(r-n)/lt}return s}var ha=class{constructor(e,s={}){this.type=Ze.Legacy,this.cache={},this.activeCapabilities=[],ar(this,e,s),this.gasPrice=G(he(e.gasPrice)),hs({gasPrice:this.gasPrice}),this.common.updateParams(s.params??aa);let r=g2(this.common,this.v);if(r!==void 0&&r!==this.common.chainId())throw p(`Common chain ID ${this.common.chainId} not matching the derived chain ID ${r}`);if(this.keccakFunction=this.common.customCrypto.keccak256??Me,this.gasPrice*this.gasLimit>kt)throw p("gas limit * gasPrice cannot exceed MAX_INTEGER (2^256-1)");this.common.gteHardfork("spuriousDragon")&&(this.isSigned()?Wm(this.v,this.common.chainId())&&this.activeCapabilities.push(ot.EIP155ReplayProtection):this.activeCapabilities.push(ot.EIP155ReplayProtection)),(s?.freeze??!0)&&Object.freeze(this)}supports(e){return this.activeCapabilities.includes(e)}isSigned(){return Tc(this)}getEffectivePriorityFee(e){return Pc(this.gasPrice,e)}raw(){return[ie(this.nonce),ie(this.gasPrice),ie(this.gasLimit),this.to!==void 0?this.to.bytes:new Uint8Array(0),ie(this.value),this.data,this.v!==void 0?ie(this.v):new Uint8Array(0),this.r!==void 0?ie(this.r):new Uint8Array(0),this.s!==void 0?ie(this.s):new Uint8Array(0)]}serialize(){return fe.encode(this.raw())}getMessageToSign(){let e=[ie(this.nonce),ie(this.gasPrice),ie(this.gasLimit),this.to!==void 0?this.to.bytes:new Uint8Array(0),ie(this.value),this.data];return this.supports(ot.EIP155ReplayProtection)&&(e.push(ie(this.common.chainId())),e.push(rt(ds(0))),e.push(rt(ds(0)))),e}getHashedMessageToSign(){let e=this.getMessageToSign();return this.keccakFunction(fe.encode(e))}getDataGas(){return Sc(this)}toCreationAddress(){return mo(this)}getIntrinsicGas(){return fr(this)}getMinimumGasLimit(){return _s(this)}getUpfrontCost(){return this.gasLimit*this.gasPrice+this.value}hash(){return dr(this)}getMessageToVerifySignature(){if(!this.isSigned()){let e=Je(this,"This transaction is not signed");throw p(e)}return this.getHashedMessageToSign()}getSenderPublicKey(){return ur(this)}addSignature(e,s,r,n=!1){s=he(s),r=he(r),n&&this.supports(ot.EIP155ReplayProtection)?e+=BigInt(35)+this.common.chainId()*lt:n&&(e+=BigInt(27));let i={...this.txOptions,common:this.common};return di({nonce:this.nonce,gasPrice:this.gasPrice,gasLimit:this.gasLimit,to:this.to,value:this.value,data:this.data,v:e,r:G(s),s:G(r)},i)}toJSON(){let e=cr(this);return e.gasPrice=we(this.gasPrice),e}getValidationErrors(){return lr(this)}isValid(){return hr(this)}verifySignature(){return mr(this)}getSenderAddress(){return pr(this)}sign(e,s=!1){return gr(this,e,s)}errorStr(){let e=br(this);return e+=` gasPrice=${this.gasPrice}`,e}};function di(t,e={}){return new ha(t,e)}function bu(t,e={}){if(!("type"in t)||t.type===void 0)return di(t,e);if(Um(t))return di(t,e);if(Dm(t))return Lc(t,e);if(Fm(t))return vc(t,e);if(Mm(t))return ua(t,e);if(Hm(t))return Oc(t,e);throw p(`Tx instantiation with type ${t?.type} not supported`)}var Nc=class{constructor(e,s=[],r=[],n,i={}){if(this.transactions=[],this.uncleHeaders=[],this.cache={},this.header=e??new yo({},i),this.common=this.header.common,this.keccakFunction=this.common.customCrypto.keccak256??Me,this.sha256Function=this.common.customCrypto.sha256??Mt,this.transactions=s,this.withdrawals=n??(this.common.isActivatedEIP(4895)?[]:void 0),this.uncleHeaders=r,r.length>0){if(this.validateUncles(),this.common.consensusType()===Rs.ProofOfAuthority){let a=this._errorMsg("Block initialization with uncleHeaders on a PoA network is not allowed");throw p(a)}if(this.common.consensusType()===Rs.ProofOfStake){let a=this._errorMsg("Block initialization with uncleHeaders on a PoS network is not allowed");throw p(a)}}if(!this.common.isActivatedEIP(4895)&&n!==void 0)throw p("Cannot have a withdrawals field if EIP 4895 is not active");(i?.freeze??!0)&&Object.freeze(this)}raw(){let e=[this.header.raw(),this.transactions.map(r=>r.supports(ot.EIP2718TypedTransaction)?r.serialize():r.raw()),this.uncleHeaders.map(r=>r.raw())],s=this.withdrawals?.map(r=>r.raw());return s&&e.push(s),e}hash(){return this.header.hash()}isGenesis(){return this.header.isGenesis()}serialize(){return fe.encode(this.raw())}async genTxTrie(){return bo(this.transactions,new Et({common:this.common}))}async transactionsTrieIsValid(){let e;return this.transactions.length===0?(e=Y(this.header.transactionsTrie,Rt),e):(this.cache.txTrieRoot===void 0&&(this.cache.txTrieRoot=await this.genTxTrie()),e=Y(this.cache.txTrieRoot,this.header.transactionsTrie),e)}getTransactionsValidationErrors(){let e=[],s=m;for(let[r,n]of this.transactions.entries()){let i=n.getValidationErrors();if(this.common.isActivatedEIP(1559)&&(n.supports(ot.EIP1559FeeMarket)?(n=n,n.maxFeePerGas<this.header.baseFeePerGas&&i.push("tx unable to pay base fee (EIP-1559 tx)")):(n=n,n.gasPrice<this.header.baseFeePerGas&&i.push("tx unable to pay base fee (non EIP-1559 tx)"))),this.common.isActivatedEIP(4844)){let o=this.common.getBlobGasSchedule().maxBlobGasPerBlock,a=this.common.param("blobGasPerBlob");Rr(n)&&(s+=BigInt(n.numBlobs())*a,s>o&&i.push(`tx causes total blob gas of ${s} to exceed maximum blob gas per block of ${o}`))}i.length>0&&e.push(`errors at tx ${r}: ${i.join(", ")}`)}return this.common.isActivatedEIP(4844)&&s!==this.header.blobGasUsed&&e.push(`invalid blobGasUsed expected=${this.header.blobGasUsed} actual=${s}`),e}transactionsAreValid(){return this.getTransactionsValidationErrors().length===0}async validateData(e=!1,s=!0,r=!1){if(r&&this.common.isActivatedEIP(7934)){let n=this.serialize(),i=this.common.param("maxRlpBlockSize");if(n.length>i){let o=this._errorMsg(`Block size exceeds maximum RLP block size limit: ${n.length} bytes > ${i} bytes`);throw p(o)}}if(s){let n=this.getTransactionsValidationErrors();if(n.length>0){let i=this._errorMsg(`invalid transactions: ${n.join(" ")}`);throw p(i)}}if(!e){if(s){for(let[n,i]of this.transactions.entries())if(!i.isSigned()){let o=this._errorMsg(`invalid transactions: transaction at index ${n} is unsigned`);throw p(o)}}if(!await this.transactionsTrieIsValid()){let n=this._errorMsg("invalid transaction trie");throw p(n)}if(!this.uncleHashIsValid()){let n=this._errorMsg("invalid uncle hash");throw p(n)}if(this.common.isActivatedEIP(4895)&&!await this.withdrawalsTrieIsValid()){let n=this._errorMsg("invalid withdrawals trie");throw p(n)}}}validateBlobTransactions(e){if(this.common.isActivatedEIP(4844)){let s=this.common.getBlobGasSchedule().maxBlobGasPerBlock,r=this.common.param("blobGasPerBlob"),n=m,i=e.calcNextExcessBlobGas(this.common);if(this.header.excessBlobGas!==i)throw p(`block excessBlobGas mismatch: have ${this.header.excessBlobGas}, want ${i}`);let o;for(let a of this.transactions)if(Rr(a)){if(o=o??this.header.getBlobGasPrice(),a.maxFeePerBlobGas<o)throw p(`blob transaction maxFeePerBlobGas ${a.maxFeePerBlobGas} < than block blob gas price ${o} - ${this.errorStr()}`);if(n+=BigInt(a.blobVersionedHashes.length)*r,n>s)throw p(`tx causes total blob gas of ${n} to exceed maximum blob gas per block of ${s}`)}if(this.header.blobGasUsed!==n)throw p(`block blobGasUsed mismatch: have ${this.header.blobGasUsed}, want ${n}`)}}uncleHashIsValid(){if(this.uncleHeaders.length===0)return Y(ti,this.header.uncleHash);let e=this.uncleHeaders.map(r=>r.raw()),s=fe.encode(e);return Y(this.keccakFunction(s),this.header.uncleHash)}async withdrawalsTrieIsValid(){if(!this.common.isActivatedEIP(4895))throw p("EIP 4895 is not activated");let e;return this.withdrawals.length===0?(e=Y(this.header.withdrawalsRoot,Rt),e):(this.cache.withdrawalsTrieRoot===void 0&&(this.cache.withdrawalsTrieRoot=await go(this.withdrawals,new Et({common:this.common}))),e=Y(this.cache.withdrawalsTrieRoot,this.header.withdrawalsRoot),e)}validateUncles(){if(this.isGenesis())return;if(this.uncleHeaders.length>2){let s=this._errorMsg("too many uncle headers");throw p(s)}let e=this.uncleHeaders.map(s=>I(s.hash()));if(new Set(e).size!==e.length){let s=this._errorMsg("duplicate uncles");throw p(s)}}validateGasLimit(e){return this.header.validateGasLimit(e.header)}toJSON(){let e=this.withdrawals?{withdrawals:this.withdrawals.map(s=>s.toJSON())}:{};return{header:this.header.toJSON(),transactions:this.transactions.map(s=>s.toJSON()),uncleHeaders:this.uncleHeaders.map(s=>s.toJSON()),...e}}toExecutionPayload(){let e=this.toJSON(),s=e.header,r=this.transactions.map(o=>I(o.serialize()))??[],n=e.withdrawals?{withdrawals:e.withdrawals}:{};return{blockNumber:s.number,parentHash:s.parentHash,feeRecipient:s.coinbase,stateRoot:s.stateRoot,receiptsRoot:s.receiptTrie,logsBloom:s.logsBloom,gasLimit:s.gasLimit,gasUsed:s.gasUsed,timestamp:s.timestamp,extraData:s.extraData,baseFeePerGas:s.baseFeePerGas,blobGasUsed:s.blobGasUsed,excessBlobGas:s.excessBlobGas,blockHash:I(this.hash()),prevRandao:s.mixHash,transactions:r,...n,parentBeaconBlockRoot:s.parentBeaconBlockRoot,requestsHash:s.requestsHash}}errorStr(){let e="";try{e=I(this.hash())}catch{e="error"}let s="";try{s=this.common.hardfork()}catch{s="error"}let r=`block number=${this.header.number} hash=${e} `;return r+=`hf=${s} baseFeePerGas=${this.header.baseFeePerGas??"none"} `,r+=`txs=${this.transactions.length} uncles=${this.uncleHeaders.length}`,r}_errorMsg(e){return`${e} (${this.errorStr()})`}};var Rc=32,ui=65;function ma(t,e){if(t.common.consensusAlgorithm()!==Or.Clique){let s=t._errorMsg(`BlockHeader.${e}() call only supported for clique PoA networks`);throw p(s)}}function yu(t){ma(t,"cliqueSigHash");let e=t.raw();return e[12]=t.extraData.subarray(0,t.extraData.length-ui),t.keccakFunction(fe.encode(e))}function xu(t){ma(t,"cliqueIsEpochTransition");let e=BigInt(t.common.consensusConfig().epoch);return t.number%e===m}function Ym(t){return ma(t,"cliqueExtraSeal"),t.extraData.subarray(-ui)}function wu(t){ma(t,"cliqueSigner");let e=Ym(t);if(e.length===0||Y(e,new Uint8Array(65)))return Gt();let s=e.subarray(0,32),r=e.subarray(32,64),n=G(e.subarray(64,65))+Yi,i=on(yu(t),n,s,r);return rm(i)}function Eu(t,e){let s=Rc+ui;if(t.extraData.length<s){let f=s-t.extraData.length;t.extraData=ge(t.extraData,new Uint8Array(f))}ma(t,"generateCliqueBlockExtraData");let r=yu(t),i=(t.common.customCrypto?.ecsign??Ns.sign)(r,e,{prehash:!1,format:"recovered"}),o=ge(i.subarray(1),i.subarray(0,1)),a=t.extraData.subarray(0,t.extraData.length-ui);return ge(a,o)}var E2=(t,e,s)=>{let r=le,n=m,i=t*s;for(;i>m;)n+=i,i=i*e/(s*r),r++;return n/s},Gc=(t,e)=>E2(e.param("minBlobGas"),t,e.param("blobGasPriceUpdateFraction"));async function go(t,e){let s=e??new Et;for(let[r,n]of t.entries())await s.put(fe.encode(r),fe.encode(n.raw()));return s.root()}async function bo(t,e){let s=e??new Et;for(let[r,n]of t.entries())await s.put(fe.encode(r),n.serialize());return s.root()}function Uc(t,e){if(t.length>1){for(let r=1;r<t.length;r++)if(t[r].type<t[r-1].type)throw p("requests are not sorted in ascending order")}let s=new Uint8Array;for(let r of t)r.bytes.length>1&&(s=ge(s,e(r.bytes)));return e(s)}function li(t={},e){let{header:s,transactions:r,uncleHeaders:n,withdrawals:i}=t,o=pa(s,e),a=[];for(let l of r??[]){let d=bu(l,{...e,common:o.common});a.push(d)}let c=[],f={...e,common:o.common,calcDifficultyFromHeader:void 0};e?.setHardfork!==void 0&&(f.setHardfork=!0);for(let l of n??[]){let d=pa(l,f);c.push(d)}let u=i?.map(gc);return new Nc(o,a,c,u,e)}function Zm(t={},e,s={}){let r=li(t,{...s,freeze:!1,skipConsensusFormatValidation:!0});return r.header.extraData=Eu(r.header,e),s?.freeze===!0&&Object.freeze(r),s?.skipConsensusFormatValidation===!1&&r.header._consensusFormatValidation(),r}function pa(t={},e={}){return new yo(t,e)}var Jm={1:{minGasLimit:5e3,gasLimitBoundDivisor:1024,targetBlobGasPerBlock:0,blobGasPerBlob:0,maxBlobGasPerBlock:0,maxExtraDataSize:32,minimumDifficulty:131072,difficultyBoundDivisor:2048,durationLimit:13,difficultyBombDelay:0},609:{difficultyBombDelay:3e6},1013:{difficultyBombDelay:5e6},2384:{difficultyBombDelay:9e6},1559:{baseFeeMaxChangeDenominator:8,elasticityMultiplier:2,initialBaseFee:1e9},3554:{difficultyBombDelay:95e5},4345:{difficultyBombDelay:107e5},4844:{targetBlobGasPerBlock:393216,blobGasPerBlob:131072,maxBlobGasPerBlock:786432,blobGasPriceUpdateFraction:3338477,minBlobGas:1,blobBaseCost:8192},5133:{difficultyBombDelay:114e5},7691:{targetBlobGasPerBlock:786432,maxBlobGasPerBlock:1179648,blobGasPriceUpdateFraction:5007716}};var I2=BigInt("0xffffffffffffff"),yo=class{get prevRandao(){if(!this.common.isActivatedEIP(4399)){let e=this._errorMsg("The prevRandao parameter can only be accessed when EIP-4399 is activated");throw p(e)}return this.mixHash}constructor(e,s={}){this.cache={hash:void 0},s.common?this.common=s.common.copy():this.common=new es({chain:$t}),this.common.updateParams(s.params??Jm),this.keccakFunction=this.common.customCrypto.keccak256??Me;let r=s.skipConsensusFormatValidation??!1,n={parentHash:new Uint8Array(32),uncleHash:ti,coinbase:Gt(),stateRoot:new Uint8Array(32),transactionsTrie:Rt,receiptTrie:Rt,logsBloom:new Uint8Array(256),difficulty:m,number:m,gasLimit:I2,gasUsed:m,timestamp:m,extraData:new Uint8Array(0),mixHash:new Uint8Array(32),nonce:new Uint8Array(8)},i=_e(e.parentHash,be.Uint8Array)??n.parentHash,o=_e(e.uncleHash,be.Uint8Array)??n.uncleHash,a=new ve(_e(e.coinbase??n.coinbase,be.Uint8Array)),c=_e(e.stateRoot,be.Uint8Array)??n.stateRoot,f=_e(e.transactionsTrie,be.Uint8Array)??n.transactionsTrie,u=_e(e.receiptTrie,be.Uint8Array)??n.receiptTrie,l=_e(e.logsBloom,be.Uint8Array)??n.logsBloom,d=_e(e.difficulty,be.BigInt)??n.difficulty,h=_e(e.number,be.BigInt)??n.number,b=_e(e.gasLimit,be.BigInt)??n.gasLimit,g=_e(e.gasUsed,be.BigInt)??n.gasUsed,y=_e(e.timestamp,be.BigInt)??n.timestamp,w=_e(e.extraData,be.Uint8Array)??n.extraData,_=_e(e.mixHash,be.Uint8Array)??n.mixHash,R=_e(e.nonce,be.Uint8Array)??n.nonce;(s.setHardfork??!1)===!0&&this.common.setHardforkBy({blockNumber:h,timestamp:y});let S={baseFeePerGas:this.common.isActivatedEIP(1559)?h===this.common.hardforkBlock(v.London)?this.common.param("initialBaseFee"):Wi:void 0,withdrawalsRoot:this.common.isActivatedEIP(4895)?Rt:void 0,blobGasUsed:this.common.isActivatedEIP(4844)?m:void 0,excessBlobGas:this.common.isActivatedEIP(4844)?m:void 0,parentBeaconBlockRoot:this.common.isActivatedEIP(4788)?new Uint8Array(32):void 0,requestsHash:this.common.isActivatedEIP(7685)?D0:void 0,blockAccessListHash:this.common.isActivatedEIP(7928)?new Uint8Array(32):void 0,slotNumber:this.common.isActivatedEIP(7843)?m:void 0},P=_e(e.baseFeePerGas,be.BigInt)??S.baseFeePerGas,H=_e(e.withdrawalsRoot,be.Uint8Array)??S.withdrawalsRoot,T=_e(e.blobGasUsed,be.BigInt)??S.blobGasUsed,U=_e(e.excessBlobGas,be.BigInt)??S.excessBlobGas,O=_e(e.parentBeaconBlockRoot,be.Uint8Array)??S.parentBeaconBlockRoot,L=_e(e.requestsHash,be.Uint8Array)??S.requestsHash,F=_e(e.blockAccessListHash,be.Uint8Array)??S.blockAccessListHash,pe=_e(e.slotNumber,be.BigInt)??S.slotNumber;if(!this.common.isActivatedEIP(1559)&&P!==void 0)throw p("A base fee for a block can only be set with EIP1559 being activated");if(!this.common.isActivatedEIP(4895)&&H!==void 0)throw p("A withdrawalsRoot for a header can only be provided with EIP4895 being activated");if(!this.common.isActivatedEIP(4844)){if(T!==void 0)throw p("blob gas used can only be provided with EIP4844 activated");if(U!==void 0)throw p("excess blob gas can only be provided with EIP4844 activated")}if(!this.common.isActivatedEIP(4788)&&O!==void 0)throw p("A parentBeaconBlockRoot for a header can only be provided with EIP4788 being activated");if(!this.common.isActivatedEIP(7685)&&L!==void 0)throw p("requestsHash can only be provided with EIP 7685 activated");if(!this.common.isActivatedEIP(7928)&&F!==void 0)throw p("blockAccessListHash can only be provided with EIP 7928 activated");if(!this.common.isActivatedEIP(7843)&&pe!==void 0)throw p("slotNumber can only be provided with EIP 7843 activated");this.parentHash=i,this.uncleHash=o,this.coinbase=a,this.stateRoot=c,this.transactionsTrie=f,this.receiptTrie=u,this.logsBloom=l,this.difficulty=d,this.number=h,this.gasLimit=b,this.gasUsed=g,this.timestamp=y,this.extraData=w,this.mixHash=_,this.nonce=R,this.baseFeePerGas=P,this.withdrawalsRoot=H,this.blobGasUsed=T,this.excessBlobGas=U,this.parentBeaconBlockRoot=O,this.requestsHash=L,this.blockAccessListHash=F,this.slotNumber=pe,this._genericFormatValidation(),this._validateDAOExtraData(),s.calcDifficultyFromHeader&&this.common.consensusAlgorithm()===Or.Ethash&&(this.difficulty=this.ethashCanonicalDifficulty(s.calcDifficultyFromHeader)),r===!1&&this._consensusFormatValidation(),(s?.freeze??!0)&&Object.freeze(this)}_genericFormatValidation(){let{parentHash:e,stateRoot:s,transactionsTrie:r,receiptTrie:n,mixHash:i,nonce:o}=this;if(e.length!==32){let a=this._errorMsg(`parentHash must be 32 bytes, received ${e.length} bytes`);throw p(a)}if(s.length!==32){let a=this._errorMsg(`stateRoot must be 32 bytes, received ${s.length} bytes`);throw p(a)}if(r.length!==32){let a=this._errorMsg(`transactionsTrie must be 32 bytes, received ${r.length} bytes`);throw p(a)}if(n.length!==32){let a=this._errorMsg(`receiptTrie must be 32 bytes, received ${n.length} bytes`);throw p(a)}if(i.length!==32){let a=this._errorMsg(`mixHash must be 32 bytes, received ${i.length} bytes`);throw p(a)}if(o.length!==8){let a=this._errorMsg(`nonce must be 8 bytes, received ${o.length} bytes`);throw p(a)}if(this.gasUsed>this.gasLimit){let a=this._errorMsg(`Invalid block: too much gas used. Used: ${this.gasUsed}, gas limit: ${this.gasLimit}`);throw p(a)}if(this.common.isActivatedEIP(1559)){if(typeof this.baseFeePerGas!="bigint"){let c=this._errorMsg("EIP1559 block has no base fee field");throw p(c)}let a=this.common.hardforkBlock(v.London);if(typeof a=="bigint"&&a!==m&&this.number===a){let c=this.common.param("initialBaseFee");if(this.baseFeePerGas!==c){let f=this._errorMsg("Initial EIP1559 block does not have initial base fee");throw p(f)}}}if(this.common.isActivatedEIP(4895)){if(this.withdrawalsRoot===void 0){let a=this._errorMsg("EIP4895 block has no withdrawalsRoot field");throw p(a)}if(this.withdrawalsRoot?.length!==32){let a=this._errorMsg(`withdrawalsRoot must be 32 bytes, received ${this.withdrawalsRoot.length} bytes`);throw p(a)}}if(this.common.isActivatedEIP(4788)){if(this.parentBeaconBlockRoot===void 0){let a=this._errorMsg("EIP4788 block has no parentBeaconBlockRoot field");throw p(a)}if(this.parentBeaconBlockRoot?.length!==32){let a=this._errorMsg(`parentBeaconBlockRoot must be 32 bytes, received ${this.parentBeaconBlockRoot.length} bytes`);throw p(a)}}if(this.common.isActivatedEIP(7685)&&this.requestsHash===void 0){let a=this._errorMsg("EIP7685 block has no requestsHash field");throw p(a)}if(this.common.isActivatedEIP(7928)){if(this.blockAccessListHash===void 0){let a=this._errorMsg("EIP7928 block has no blockAccessListHash field");throw p(a)}if(this.blockAccessListHash?.length!==32){let a=this._errorMsg(`blockAccessListHash must be 32 bytes, received ${this.blockAccessListHash.length} bytes`);throw p(a)}}if(this.common.isActivatedEIP(7843)&&this.slotNumber===void 0){let a=this._errorMsg("EIP7843 block has no slotNumber field");throw p(a)}}_consensusFormatValidation(){let{nonce:e,uncleHash:s,difficulty:r,extraData:n,number:i}=this;if(this.common.consensusAlgorithm()===Or.Ethash&&i>m&&this.extraData.length>this.common.param("maxExtraDataSize")){let o=this._errorMsg("invalid amount of extra data");throw p(o)}if(this.common.consensusAlgorithm()===Or.Clique){let o=Rc+ui;if(xu(this)){let a=this.extraData.length-o;if(a%20!==0){let c=this._errorMsg(`invalid signer list length in extraData, received signer length of ${a} (not divisible by 20)`);throw p(c)}if(!this.coinbase.isZero()){let c=this._errorMsg(`coinbase must be filled with zeros on epoch transition blocks, received ${this.coinbase}`);throw p(c)}}else if(this.extraData.length!==o){let a=this._errorMsg(`extraData must be ${o} bytes on non-epoch transition blocks, received ${this.extraData.length} bytes`);throw p(a)}if(!Y(this.mixHash,new Uint8Array(32))){let a=this._errorMsg(`mixHash must be filled with zeros, received ${this.mixHash}`);throw p(a)}}if(this.common.consensusType()===Rs.ProofOfStake){let o=!1,a="";if(Y(s,ti)||(a+=`, uncleHash: ${I(s)} (expected: ${I(ti)})`,o=!0),i!==m&&(r!==m&&(a+=`, difficulty: ${r} (expected: 0)`,o=!0),n.length>32&&(a+=`, extraData: ${I(n)} (cannot exceed 32 bytes length, received ${n.length} bytes)`,o=!0),Y(e,new Uint8Array(8))||(a+=`, nonce: ${I(e)} (expected: ${I(new Uint8Array(8))})`,o=!0)),o){let c=this._errorMsg(`Invalid PoS block: ${a}`);throw p(c)}}}validateGasLimit(e){let s=e.gasLimit,r=this.common.hardforkBlock(v.London);if(typeof r=="bigint"&&r!==m&&this.number===r){let c=this.common.param("elasticityMultiplier");s=s*c}let n=this.gasLimit,i=s/this.common.param("gasLimitBoundDivisor"),o=s+i,a=s-i;if(n>=o){let c=this._errorMsg(`gas limit increased too much. Gas limit: ${n}, max gas limit: ${o}`);throw p(c)}if(n<=a){let c=this._errorMsg(`gas limit decreased too much. Gas limit: ${n}, min gas limit: ${a}`);throw p(c)}if(n<this.common.param("minGasLimit")){let c=this._errorMsg(`gas limit decreased below minimum gas limit. Gas limit: ${n}, minimum gas limit: ${this.common.param("minGasLimit")}`);throw p(c)}}calcNextBaseFee(){if(!this.common.isActivatedEIP(1559)){let n=this._errorMsg("calcNextBaseFee() can only be called with EIP1559 being activated");throw p(n)}let e,s=this.common.param("elasticityMultiplier"),r=this.gasLimit/s;if(r===this.gasUsed)e=this.baseFeePerGas;else if(this.gasUsed>r){let n=this.gasUsed-r,i=this.common.param("baseFeeMaxChangeDenominator"),o=this.baseFeePerGas*n/r/i;e=(o>le?o:le)+this.baseFeePerGas}else{let n=r-this.gasUsed,i=this.common.param("baseFeeMaxChangeDenominator"),o=this.baseFeePerGas*n/r/i;e=this.baseFeePerGas-o>m?this.baseFeePerGas-o:m}return e}getBlobGasPrice(){if(this.excessBlobGas===void 0)throw p("header must have excessBlobGas field populated");return Gc(this.excessBlobGas,this.common)}calcDataFee(e){let r=this.common.param("blobGasPerBlob")*BigInt(e),n=this.getBlobGasPrice();return r*n}calcNextExcessBlobGas(e){let s=this.excessBlobGas??m,r=this.blobGasUsed??m,{targetBlobGasPerBlock:n,maxBlobGasPerBlock:i}=e.getBlobGasSchedule();if(s+r<n)return m;if(e.isActivatedEIP(7918)){let o=e.param("blobBaseCost"),a=e.param("blobGasPerBlob"),c=this.baseFeePerGas??m,f=Gc(s,e);if(o*c>a*f){let u=r*(i-n)/i;return s+u}}return s+r-n}calcNextBlobGasPrice(e){return Gc(this.calcNextExcessBlobGas(e),e)}raw(){let e=[this.parentHash,this.uncleHash,this.coinbase.bytes,this.stateRoot,this.transactionsTrie,this.receiptTrie,this.logsBloom,ie(this.difficulty),ie(this.number),ie(this.gasLimit),ie(this.gasUsed),ie(this.timestamp??m),this.extraData,this.mixHash,this.nonce];return this.common.isActivatedEIP(1559)&&e.push(ie(this.baseFeePerGas)),this.common.isActivatedEIP(4895)&&e.push(this.withdrawalsRoot),this.common.isActivatedEIP(4844)&&(e.push(ie(this.blobGasUsed)),e.push(ie(this.excessBlobGas))),this.common.isActivatedEIP(4788)&&e.push(this.parentBeaconBlockRoot),this.common.isActivatedEIP(7685)&&e.push(this.requestsHash),this.common.isActivatedEIP(7928)&&e.push(this.blockAccessListHash),this.common.isActivatedEIP(7843)&&e.push(ie(this.slotNumber)),e}hash(){var e;return Object.isFrozen(this)?((e=this.cache).hash??(e.hash=this.keccakFunction(fe.encode(this.raw()))),this.cache.hash):this.keccakFunction(fe.encode(this.raw()))}isGenesis(){return this.number===m}ethashCanonicalDifficulty(e){if(this.common.consensusType()!==Rs.ProofOfWork){let u=this._errorMsg("difficulty calculation is only supported on PoW chains");throw p(u)}if(this.common.consensusAlgorithm()!==Or.Ethash){let u=this._errorMsg("difficulty calculation currently only supports the ethash algorithm");throw p(u)}let s=this.timestamp,{timestamp:r,difficulty:n}=e,i=this.common.param("minimumDifficulty"),o=n/this.common.param("difficultyBoundDivisor"),a=this.number,c;if(this.common.gteHardfork(v.Byzantium)){let u=Y(e.uncleHash,ti)?1:2,l=BigInt(u)-(s-r)/BigInt(9),d=BigInt(-99);d>l&&(l=d),c=n+o*l}if(this.common.gteHardfork(v.Byzantium))a=a-this.common.param("difficultyBombDelay"),a<m&&(a=m);else if(this.common.gteHardfork(v.Homestead)){let u=le-(s-r)/BigInt(10),l=BigInt(-99);l>u&&(u=l),c=n+o*u}else r+this.common.param("durationLimit")>s?c=o+n:c=n-o;let f=a/BigInt(1e5)-lt;return f>=0&&(c=c+lt**f),c<i&&(c=i),c}serialize(){return fe.encode(this.raw())}toJSON(){let e=this.withdrawalsRoot?{withdrawalsRoot:I(this.withdrawalsRoot)}:{},s={parentHash:I(this.parentHash),uncleHash:I(this.uncleHash),coinbase:this.coinbase.toString(),stateRoot:I(this.stateRoot),transactionsTrie:I(this.transactionsTrie),...e,receiptTrie:I(this.receiptTrie),logsBloom:I(this.logsBloom),difficulty:we(this.difficulty),number:we(this.number),gasLimit:we(this.gasLimit),gasUsed:we(this.gasUsed),timestamp:we(this.timestamp),extraData:I(this.extraData),mixHash:I(this.mixHash),nonce:I(this.nonce)};return this.common.isActivatedEIP(1559)&&(s.baseFeePerGas=we(this.baseFeePerGas)),this.common.isActivatedEIP(4844)&&(s.blobGasUsed=we(this.blobGasUsed),s.excessBlobGas=we(this.excessBlobGas)),this.common.isActivatedEIP(4788)&&(s.parentBeaconBlockRoot=I(this.parentBeaconBlockRoot)),this.common.isActivatedEIP(7685)&&(s.requestsHash=I(this.requestsHash)),this.common.isActivatedEIP(7928)&&(s.blockAccessListHash=I(this.blockAccessListHash)),this.common.isActivatedEIP(7843)&&(s.slotNumber=we(this.slotNumber)),s}_validateDAOExtraData(){if(!this.common.hardforkIsActiveOnBlock(v.Dao,this.number))return;let e=this.common.hardforkBlock(v.Dao);if(e===null||this.number<e)return;let s=se("0x64616f2d686172642d666f726b"),r=BigInt(9);if(this.number-e<=r&&!Y(this.extraData,s)){let i=this._errorMsg(`extraData should be 'dao-hard-fork', got ${oc(this.extraData)} (hex: ${I(this.extraData)})`);throw p(i)}}errorStr(){let e="";try{e=I(this.hash())}catch{e="error"}let s="";try{s=this.common.hardfork()}catch{s="error"}let r=`block header number=${this.number} hash=${e} `;return r+=`hf=${s} baseFeePerGas=${this.baseFeePerGas??"none"}`,r}_errorMsg(e){return`${e} (${this.errorStr()})`}};var M={OUT_OF_BOUNDS:"Trying to read out of bounds",VERIFY_UINT:"Uint does not match expected value ",VERIFY_BYTES:"Bytes do not match expected value",FORMAT:"err: invalid format",MAGIC:"err: invalid magic",VERSION:"err: invalid eof version",KIND_TYPE:"err: expected kind types",KIND_CODE:"err: expected kind code",KIND_DATA:"err: expected kind data",TERMINATOR:"err: expected terminator",TYPE_SIZE:"missing type size",INVALID_TYPE_SIZE:"err: type section size invalid",CODE_SIZE:"missing code size",CODE_SECTION_SIZE:"code section should be at least one byte",INVALID_CODE_SIZE:"code size does not match type size",DATA_SIZE:"missing data size",CONTAINER_SIZE:"missing container size",CONTAINER_SECTION_SIZE:"container section should at least contain one section and at most 255 sections",TYPE_SECTIONS:"err: mismatch of code sections count and type signatures",INPUTS:"expected inputs",OUTPUTS:"expected outputs",MAX_INPUTS:"inputs exceeds 127, the maximum, got: ",MAX_OUTPUTS:"outputs exceeds 127, the maximum, got: ",CODE0_INPUTS:"first code section should have 0 inputs",CODE0_OUTPUTS:"first code section should have 0x80 (terminating section) outputs",MAX_STACK_HEIGHT:"expected maxStackHeight",MAX_STACK_HEIGHT_LIMIT:"stack height limit of 1024 exceeded: ",MIN_CODE_SECTIONS:"should have at least 1 code section",CODE_SECTION:"expected a code section",DATA_SECTION:"Expected data section",CONTAINER_SECTION:"expected a container section",CONTAINER_SECTION_MIN:"container section should be at least 1 byte",INVALID_EOF_CREATE_TARGET:"EOFCREATE targets an undefined container",INVALID_RETURN_CONTRACT_TARGET:"RETURNCONTRACT targets an undefined container",CONTAINER_DOUBLE_TYPE:"Container is targeted by both EOFCREATE and RETURNCONTRACT",UNREACHABLE_CONTAINER_SECTIONS:"Unreachable containers (by both EOFCREATE and RETURNCONTRACT)",CONTAINER_TYPE_ERROR:"Container contains opcodes which this mode (deployment mode / init code / runtime mode) cannot have",DANGLING_BYTES:"got dangling bytes in body",INVALID_OPCODE:"invalid opcode",INVALID_TERMINATOR:"invalid terminating opcode",OPCODE_INTERMEDIATES_OOB:"invalid opcode: intermediates out-of-bounds",INVALID_RJUMP:"invalid rjump* target",INVALID_CALL_TARGET:"invalid callf/jumpf target",INVALID_CALLF_RETURNING:"invalid callf: calls to non-returning function",INVALID_STACK_HEIGHT:"invalid stack height",INVALID_JUMPF:"invalid jumpf target (output count)",INVALID_RETURNING_SECTION:"invalid returning code section: section is not returning",RETURNING_NO_RETURN:"invalid section: section should return but has no RETF/JUMP to return",RJUMPV_TABLE_SIZE0:"invalid RJUMPV: table size 0",UNREACHABLE_CODE_SECTIONS:"unreachable code sections",UNREACHABLE_CODE:"unreachable code (by forward jumps)",DATALOADN_OOB:"DATALOADN reading out of bounds",MAX_STACK_HEIGHT_VIOLATION:"Max stack height does not match the reported max stack height",STACK_UNDERFLOW:"Stack underflow",STACK_OVERFLOW:"Stack overflow",UNSTABLE_STACK:"Unstable stack (can reach stack under/overflow by jumps)",RETF_NO_RETURN:"Trying to return to undefined function",RETURN_STACK_OVERFLOW:"Return stack overflow",INVALID_EXTCALL_TARGET:"invalid extcall target: address > 20 bytes",INVALID_RETURN_CONTRACT_DATA_SIZE:"invalid RETURNCONTRACT: data size lower than expected"};function de(t,...e){switch(t){case M.OUT_OF_BOUNDS:{let s=e[0];throw s===0||s===2||s===3||s===6?p(e[1]):p(M.OUT_OF_BOUNDS+" ")}case M.VERIFY_BYTES:{let s=e[0];throw s===0||s===2||s===3||s===6?p(e[1]):p(M.VERIFY_BYTES+` at pos: ${e[0]}: ${e[1]}`)}case M.VERIFY_UINT:{let s=e[0];throw s===0||s===2||s===3||s===6||s===18?p(e[1]):p(M.VERIFY_UINT+`at pos: ${e[0]}: ${e[1]}`)}case M.TYPE_SIZE:throw p(M.TYPE_SIZE+e[0]);case M.TYPE_SECTIONS:throw p(`${M.TYPE_SECTIONS} (types ${e[0]} code ${e[1]})`);case M.INVALID_TYPE_SIZE:throw p(M.INVALID_TYPE_SIZE);case M.INVALID_CODE_SIZE:throw p(M.INVALID_CODE_SIZE+e[0]);case M.INPUTS:throw p(`${M.INPUTS} - typeSection ${e[0]}`);case M.OUTPUTS:throw p(`${M.OUTPUTS} - typeSection ${e[0]}`);case M.CODE0_INPUTS:throw p("first code section should have 0 inputs");case M.CODE0_OUTPUTS:throw p("first code section should have 0 outputs");case M.MAX_INPUTS:throw p(M.MAX_INPUTS+`${e[1]} - code section ${e[0]}`);case M.MAX_OUTPUTS:throw p(M.MAX_OUTPUTS+`${e[1]} - code section ${e[0]}`);case M.CODE_SECTION:throw p(`expected code: codeSection ${e[0]}: `);case M.DATA_SECTION:throw p(M.DATA_SECTION);case M.MAX_STACK_HEIGHT:throw p(`${M.MAX_STACK_HEIGHT} - typeSection ${e[0]}: `);case M.MAX_STACK_HEIGHT_LIMIT:throw p(`${M.MAX_STACK_HEIGHT_LIMIT}, got: ${e[1]} - typeSection ${e[0]}`);case M.DANGLING_BYTES:throw p(M.DANGLING_BYTES);default:throw p(t)}}var Dr={0:{inputs:0,outputs:0,name:"STOP",intermediates:0,terminating:!0},1:{inputs:2,outputs:1,name:"ADD",intermediates:0},2:{inputs:2,outputs:1,name:"MUL",intermediates:0},3:{inputs:2,outputs:1,name:"SUB",intermediates:0},4:{inputs:2,outputs:1,name:"DIV",intermediates:0},5:{inputs:2,outputs:1,name:"SDIV",intermediates:0},6:{inputs:2,outputs:1,name:"MOD",intermediates:0},7:{inputs:2,outputs:1,name:"SMOD",intermediates:0},8:{inputs:3,outputs:1,name:"ADDMOD",intermediates:0},9:{inputs:3,outputs:1,name:"MULMOD",intermediates:0},10:{inputs:2,outputs:1,name:"EXP",intermediates:0},11:{inputs:2,outputs:1,name:"SIGNEXTEND",intermediates:0},16:{inputs:2,outputs:1,name:"LT",intermediates:0},17:{inputs:2,outputs:1,name:"GT",intermediates:0},18:{inputs:2,outputs:1,name:"SLT",intermediates:0},19:{inputs:2,outputs:1,name:"SGT",intermediates:0},20:{inputs:2,outputs:1,name:"EQ",intermediates:0},21:{inputs:1,outputs:1,name:"ISZERO",intermediates:0},22:{inputs:2,outputs:1,name:"AND",intermediates:0},23:{inputs:2,outputs:1,name:"OR",intermediates:0},24:{inputs:2,outputs:1,name:"XOR",intermediates:0},25:{inputs:1,outputs:1,name:"NOT",intermediates:0},26:{inputs:2,outputs:1,name:"BYTE",intermediates:0},27:{inputs:2,outputs:1,name:"SHL",intermediates:0},28:{inputs:2,outputs:1,name:"SHR",intermediates:0},29:{inputs:2,outputs:1,name:"SAR",intermediates:0},32:{inputs:2,outputs:1,name:"SHA3",intermediates:0},48:{inputs:0,outputs:1,name:"ADDRESS",intermediates:0},49:{inputs:1,outputs:1,name:"BALANCE",intermediates:0},50:{inputs:0,outputs:1,name:"ORIGIN",intermediates:0},51:{inputs:0,outputs:1,name:"CALLER",intermediates:0},52:{inputs:0,outputs:1,name:"CALLVALUE",intermediates:0},53:{inputs:1,outputs:1,name:"CALLDATALOAD",intermediates:0},54:{inputs:0,outputs:1,name:"CALLDATASIZE",intermediates:0},55:{inputs:3,outputs:0,name:"CALLDATACOPY",intermediates:0},58:{inputs:0,outputs:1,name:"GASPRICE",intermediates:0},61:{inputs:0,outputs:1,name:"RETURNDATASIZE",intermediates:0},62:{inputs:3,outputs:0,name:"RETURNDATACOPY",intermediates:0},64:{inputs:1,outputs:1,name:"BLOCKHASH",intermediates:0},65:{inputs:0,outputs:1,name:"COINBASE",intermediates:0},66:{inputs:0,outputs:1,name:"TIMESTAMP",intermediates:0},67:{inputs:0,outputs:1,name:"NUMBER",intermediates:0},68:{inputs:0,outputs:1,name:"PREVRANDAO",intermediates:0},69:{inputs:0,outputs:1,name:"GASLIMIT",intermediates:0},75:{inputs:0,outputs:1,name:"SLOTNUM",intermediates:0},70:{inputs:0,outputs:1,name:"CHAINID",intermediates:0},71:{inputs:0,outputs:1,name:"SELFBALANCE",intermediates:0},72:{inputs:0,outputs:1,name:"BASEFEE",intermediates:0},73:{inputs:1,outputs:1,name:"BLOBAHASH",intermediates:0},74:{inputs:0,outputs:1,name:"BLOBBASEFEE",intermediates:0},80:{inputs:1,outputs:0,name:"POP",intermediates:0},81:{inputs:1,outputs:1,name:"MLOAD",intermediates:0},82:{inputs:2,outputs:0,name:"MSTORE",intermediates:0},83:{inputs:2,outputs:0,name:"MSTORE8",intermediates:0},84:{inputs:1,outputs:1,name:"SLOAD",intermediates:0},85:{inputs:2,outputs:0,name:"SSTORE",intermediates:0},89:{inputs:0,outputs:1,name:"MSIZE",intermediates:0},91:{inputs:0,outputs:0,name:"NOOP",intermediates:0},92:{inputs:1,outputs:1,name:"TLOAD",intermediates:0},93:{inputs:2,outputs:0,name:"TSTORE",intermediates:0},94:{inputs:3,outputs:0,name:"MCOPY",intermediates:0},95:{inputs:0,outputs:1,name:"PUSH0",intermediates:0},96:{inputs:0,outputs:1,name:"PUSH1",intermediates:1},97:{inputs:0,outputs:1,name:"PUSH2",intermediates:2},98:{inputs:0,outputs:1,name:"PUSH3",intermediates:3},99:{inputs:0,outputs:1,name:"PUSH4",intermediates:4},100:{inputs:0,outputs:1,name:"PUSH5",intermediates:5},101:{inputs:0,outputs:1,name:"PUSH6",intermediates:6},102:{inputs:0,outputs:1,name:"PUSH7",intermediates:7},103:{inputs:0,outputs:1,name:"PUSH8",intermediates:8},104:{inputs:0,outputs:1,name:"PUSH9",intermediates:9},105:{inputs:0,outputs:1,name:"PUSH10",intermediates:10},106:{inputs:0,outputs:1,name:"PUSH11",intermediates:11},107:{inputs:0,outputs:1,name:"PUSH12",intermediates:12},108:{inputs:0,outputs:1,name:"PUSH13",intermediates:13},109:{inputs:0,outputs:1,name:"PUSH14",intermediates:14},110:{inputs:0,outputs:1,name:"PUSH15",intermediates:15},111:{inputs:0,outputs:1,name:"PUSH16",intermediates:16},112:{inputs:0,outputs:1,name:"PUSH17",intermediates:17},113:{inputs:0,outputs:1,name:"PUSH18",intermediates:18},114:{inputs:0,outputs:1,name:"PUSH19",intermediates:19},115:{inputs:0,outputs:1,name:"PUSH20",intermediates:20},116:{inputs:0,outputs:1,name:"PUSH21",intermediates:21},117:{inputs:0,outputs:1,name:"PUSH22",intermediates:22},118:{inputs:0,outputs:1,name:"PUSH23",intermediates:23},119:{inputs:0,outputs:1,name:"PUSH24",intermediates:24},120:{inputs:0,outputs:1,name:"PUSH25",intermediates:25},121:{inputs:0,outputs:1,name:"PUSH26",intermediates:26},122:{inputs:0,outputs:1,name:"PUSH27",intermediates:27},123:{inputs:0,outputs:1,name:"PUSH28",intermediates:28},124:{inputs:0,outputs:1,name:"PUSH29",intermediates:29},125:{inputs:0,outputs:1,name:"PUSH30",intermediates:30},126:{inputs:0,outputs:1,name:"PUSH31",intermediates:31},127:{inputs:0,outputs:1,name:"PUSH32",intermediates:32},128:{inputs:1,outputs:2,name:"DUP1",intermediates:0},129:{inputs:2,outputs:3,name:"DUP2",intermediates:0},130:{inputs:3,outputs:4,name:"DUP3",intermediates:0},131:{inputs:4,outputs:5,name:"DUP4",intermediates:0},132:{inputs:5,outputs:6,name:"DUP5",intermediates:0},133:{inputs:6,outputs:7,name:"DUP6",intermediates:0},134:{inputs:7,outputs:8,name:"DUP7",intermediates:0},135:{inputs:8,outputs:9,name:"DUP8",intermediates:0},136:{inputs:9,outputs:10,name:"DUP9",intermediates:0},137:{inputs:10,outputs:11,name:"DUP10",intermediates:0},138:{inputs:11,outputs:12,name:"DUP11",intermediates:0},139:{inputs:12,outputs:13,name:"DUP12",intermediates:0},140:{inputs:13,outputs:14,name:"DUP13",intermediates:0},141:{inputs:14,outputs:15,name:"DUP14",intermediates:0},142:{inputs:15,outputs:16,name:"DUP15",intermediates:0},143:{inputs:16,outputs:17,name:"DUP16",intermediates:0},144:{inputs:2,outputs:2,name:"SWAP1",intermediates:0},145:{inputs:3,outputs:3,name:"SWAP2",intermediates:0},146:{inputs:4,outputs:4,name:"SWAP3",intermediates:0},147:{inputs:5,outputs:5,name:"SWAP4",intermediates:0},148:{inputs:6,outputs:6,name:"SWAP5",intermediates:0},149:{inputs:7,outputs:7,name:"SWAP6",intermediates:0},150:{inputs:8,outputs:8,name:"SWAP7",intermediates:0},151:{inputs:9,outputs:9,name:"SWAP8",intermediates:0},152:{inputs:10,outputs:10,name:"SWAP9",intermediates:0},153:{inputs:11,outputs:11,name:"SWAP10",intermediates:0},154:{inputs:12,outputs:12,name:"SWAP11",intermediates:0},155:{inputs:13,outputs:13,name:"SWAP12",intermediates:0},156:{inputs:14,outputs:14,name:"SWAP13",intermediates:0},157:{inputs:15,outputs:15,name:"SWAP14",intermediates:0},158:{inputs:16,outputs:16,name:"SWAP15",intermediates:0},159:{inputs:17,outputs:17,name:"SWAP16",intermediates:0},160:{inputs:2,outputs:0,name:"LOG0",intermediates:0},161:{inputs:3,outputs:0,name:"LOG1",intermediates:0},162:{inputs:4,outputs:0,name:"LOG2",intermediates:0},163:{inputs:5,outputs:0,name:"LOG3",intermediates:0},164:{inputs:6,outputs:0,name:"LOG4",intermediates:0},208:{inputs:1,outputs:1,name:"DATALOAD",intermediates:0},209:{inputs:0,outputs:1,name:"DATALOADN",intermediates:2},210:{inputs:0,outputs:1,name:"DATASIZE",intermediates:0},211:{inputs:3,outputs:0,name:"DATACOPY",intermediates:0},224:{inputs:0,outputs:0,name:"RJUMP",intermediates:2},225:{inputs:1,outputs:0,name:"RJUMPI",intermediates:2},226:{inputs:1,outputs:0,name:"RJUMPV",intermediates:0},227:{inputs:0,outputs:0,name:"CALLF",intermediates:2},228:{inputs:0,outputs:0,name:"RETF",intermediates:0,terminating:!0},229:{inputs:0,outputs:0,name:"JUMPF",intermediates:2,terminating:!0},230:{inputs:0,outputs:1,name:"DUPN",intermediates:1},231:{inputs:0,outputs:0,name:"SWAPN",intermediates:1},232:{inputs:0,outputs:0,name:"EXCHANGE",intermediates:1},236:{inputs:4,outputs:1,name:"EOFCREATE",intermediates:1},238:{inputs:2,outputs:0,name:"RETURNCONTRACT",intermediates:1,terminating:!0},243:{inputs:2,outputs:0,name:"RETURN",intermediates:0,terminating:!0},247:{inputs:1,outputs:1,name:"RETURNDATALOAD",intermediates:0},248:{inputs:4,outputs:1,name:"EXTCALL",intermediates:0},249:{inputs:3,outputs:1,name:"EXTDELEGATECALL",intermediates:0},251:{inputs:3,outputs:1,name:"EXTSTATICCALL",intermediates:0},253:{inputs:2,outputs:0,name:"REVERT",intermediates:0,terminating:!0},254:{inputs:0,outputs:0,name:"INVALID",intermediates:0,terminating:!0}};var As={InitCode:"initCode",DeploymentCode:"deploymentCode",RuntimeCode:"runtimeCode"};function ep(t,e,s=As.RuntimeCode){return B2(t,e,s)}function Xm(t,e){return new DataView(t.buffer).getInt16(e)}function Qm(t,e){return new DataView(t.buffer).getUint16(e)}function B2(t,e,s=As.RuntimeCode){let r=new Map,n=e.getActiveOpcodes(),i=new Set;for(let[d]of n)i.add(d);i.add(254),i.delete(56),i.delete(57),i.delete(90),i.delete(59),i.delete(60),i.delete(63),i.delete(242),i.delete(255),i.delete(86),i.delete(87),i.delete(88),i.delete(240),i.delete(245);let o=new Set;o.add(0),o.add(243),o.add(253),o.add(254),o.add(238),o.add(228),o.add(229),o.add(224);for(let d of o)i.has(d)||o.delete(d);let a=new Set,c={},f=-1;for(let d of t.body.codeSections){let g=function(O){h.has(O)&&de(M.INVALID_RJUMP),b.add(O)},y=function(O){b.has(O)&&de(M.INVALID_RJUMP),h.add(O)},h=new Set,b=new Set;f++,c[f]=new Set;let w=t.body.typeSections[f].outputs===128,_=!1,R=new Set;R.add(0);let x=0,S=0,P=t.body.typeSections[f].inputs,H=P,T=[P],U=[P];for(;x<d.length;){let O=new Set;R.has(x)||de(M.UNREACHABLE_CODE),(T[x]===void 0||U[x]===void 0)&&de(M.UNREACHABLE_CODE),a.add(x);let L=d[x],F=T[x],pe=U[x],Ee=Dr[L].inputs,A=Dr[L].outputs;F-Ee<0&&de(M.STACK_UNDERFLOW);let B=A-Ee,q=F+B,Z=pe+B;if(Z>1024&&de(M.STACK_OVERFLOW),w&&L===228&&de(M.INVALID_RETURNING_SECTION),S=L,i.has(L)||de(M.INVALID_OPCODE),L===224||L===225){let D=Xm(d,x+1)+x+3;(D<0||D>=d.length)&&de(M.INVALID_RJUMP),O.add(D),g(D),R.add(D),L===224&&!R.has(x+3)&&x+3<d.length&&de(M.UNREACHABLE_CODE)}else if(L===226){let D=d[x+1]+1;D===void 0?de(M.OPCODE_INTERMEDIATES_OOB):D===0&&de(M.RJUMPV_TABLE_SIZE0),x+D*2+2>=d.length&&de(M.OPCODE_INTERMEDIATES_OOB);let ee=x+2+D*2;for(let C=0;C<D;C++){let k=x+2+C*2;y(k),y(k+1);let N=Xm(d,k)+ee;(N<0||N>=d.length)&&de(M.OPCODE_INTERMEDIATES_OOB),O.add(N),g(N),R.add(N)}y(x+1),x+=2*D+1}else if(L===227||L===229){let D=Qm(d,x+1);if(c[f].add(D),D>=t.header.codeSizes.length&&de(M.INVALID_CALL_TARGET),L===227){let ee=t.body.typeSections[D].outputs,C=t.body.typeSections[D].inputs;ee===128&&de(M.INVALID_CALLF_RETURNING),F<C&&de(M.STACK_UNDERFLOW),pe+t.body.typeSections[D].maxStackHeight-C>1024&&de(M.STACK_OVERFLOW),q+=ee-C,Z+=ee-C}else{let ee=t.body.typeSections[f].outputs,C=t.body.typeSections[D].outputs,k=t.body.typeSections[D].inputs,N=C===128;if(C>ee&&!N&&de(M.INVALID_JUMPF),w&&C<=127&&de(M.INVALID_RETURNING_SECTION),N)F<k&&de(M.STACK_UNDERFLOW);else{let V=ee+k-C;F===pe&&pe===V||de(M.INVALID_STACK_HEIGHT),_=!0}pe+t.body.typeSections[D].maxStackHeight-k>1024&&de(M.STACK_OVERFLOW)}}else if(L===228){let D=t.body.typeSections[f].outputs;F===pe&&pe===D||de(M.INVALID_STACK_HEIGHT),_=!0}else if(L===230)d[x+1]+1>F&&de(M.STACK_UNDERFLOW);else if(L===231)d[x+1]+2>F&&de(M.STACK_UNDERFLOW);else if(L===232){let D=d[x+1],ee=(D>>4)+1,C=(D&15)+1;ee+C+1>F&&de(M.STACK_UNDERFLOW)}else if(L===236){let D=d[x+1];D>=t.header.containerSizes.length&&de(M.INVALID_EOF_CREATE_TARGET),r.has(D)&&r.get(D)!==As.InitCode&&de(M.CONTAINER_DOUBLE_TYPE),r.set(D,As.InitCode)}else if(L===238){s!==As.InitCode&&de(M.CONTAINER_TYPE_ERROR);let D=d[x+1];D>=t.header.containerSizes.length&&de(M.INVALID_RETURN_CONTRACT_TARGET),r.has(D)&&r.get(D)!==As.DeploymentCode&&de(M.CONTAINER_DOUBLE_TYPE),r.set(D,As.DeploymentCode)}else if(L===209){let ee=Qm(d,x+1)+32;t.header.dataSize<ee&&de(M.DATALOADN_OOB)}else(L===0||L===243)&&s===As.InitCode&&de(M.CONTAINER_TYPE_ERROR);let K=Dr[L].intermediates;if(K>0){for(let D=1;D<=K;D++)y(x+D);x+=K}x>=d.length&&de(M.OPCODE_INTERMEDIATES_OOB),x++,Dr[L].terminating===void 0&&(R.add(x),L!==224&&O.add(x));for(let D of O)D<x&&(T[D]!==q||U[D]!==Z)&&de(M.UNSTABLE_STACK),U[D]===void 0?(T[D]=q,U[D]=Z):(T[D]=Math.min(T[D],q),U[D]=Math.max(U[D],Z));H=Math.max(Z,H)}o.has(S)||de(M.INVALID_TERMINATOR),t.body.typeSections[f].maxStackHeight!==H&&de(M.MAX_STACK_HEIGHT_VIOLATION),H>1024&&de(M.MAX_STACK_HEIGHT_LIMIT),!_&&!w&&de(M.RETURNING_NO_RETURN)}let u=new Set;u.add(0);let l=[0];for(;l.length>0;){let d=c[l.pop()];for(let h of d)u.has(h)||(u.add(h),l.push(h))}return u.size!==t.header.codeSizes.length&&de(M.UNREACHABLE_CODE_SECTIONS),r.size!==t.header.containerSizes.length&&de(M.UNREACHABLE_CONTAINER_SECTIONS),r}var Is={Default:"default",Initmode:"initMode",TxInitmode:"txInitMode"},Dc=class{constructor(e){this.data=e,this.ptr=0}readBytes(e,s){let r=this.ptr+e;r>this.data.length&&de(M.OUT_OF_BOUNDS,this.ptr,s);let n=this.ptr;return this.ptr+=e,this.data.slice(n,r)}readUint(e){return this.ptr>=this.data.length&&de(M.OUT_OF_BOUNDS,this.ptr,e),this.data[this.ptr++]}verifyUint(e,s){this.readUint()!==e&&de(M.VERIFY_UINT,this.ptr-1,s)}readUint16(e){this.ptr+2>this.data.length&&de(M.OUT_OF_BOUNDS,this.ptr,e);let r=this.ptr;return this.ptr+=2,new DataView(this.data.buffer).getUint16(r)}getPtr(){return this.ptr}readRemainder(){return this.data.slice(this.ptr)}isAtEnd(){return this.ptr===this.data.length}},Au=class{constructor(e){if(e.length>49152)throw p("err: container size more than maximum valid size");let s=new Dc(e);if(s.verifyUint(239,M.FORMAT),s.verifyUint(0,M.MAGIC),s.verifyUint(1,M.VERSION),e.length<15)throw p("err: container size less than minimum valid size");s.verifyUint(1,M.KIND_TYPE);let r=s.readUint16(M.TYPE_SIZE);if(r<4&&de(M.INVALID_TYPE_SIZE,r),r%4!==0&&de(M.INVALID_TYPE_SIZE,r),r>4096)throw p(`err: number of code sections must not exceed 1024 (got ${r})`);s.verifyUint(2,M.KIND_CODE);let n=s.readUint16(M.CODE_SIZE);n<1&&de(M.MIN_CODE_SECTIONS),n!==r/4&&de(M.TYPE_SECTIONS,r/4,n);let i=[];for(let u=0;u<n;u++){let l=s.readUint16(M.CODE_SECTION);l<1&&de(M.CODE_SECTION_SIZE),i.push(l)}let o=s.readUint(),a=[];if(o===3){let u=s.readUint16(M.CONTAINER_SIZE);u<1&&de(M.CONTAINER_SECTION_SIZE),u>256&&de(M.CONTAINER_SECTION_SIZE);for(let l=0;l<u;l++){let d=s.readUint16(M.CONTAINER_SECTION);d<1&&de(M.CONTAINER_SECTION_MIN),a.push(d)}o=s.readUint()}o!==4&&de(M.KIND_DATA),this.dataSizePtr=s.getPtr();let c=s.readUint16(M.DATA_SIZE);s.verifyUint(0,M.TERMINATOR),this.typeSize=r,this.codeSizes=i,this.containerSizes=a,this.dataSize=c,this.buffer=e.slice(0,s.getPtr());let f=this.buffer.length+this.typeSize;this.codeStartPos=[f]}sections(){return[this.typeSize,this.codeSizes,this.containerSizes,this.dataSize]}sectionSizes(){return[1,this.codeSizes.length,this.containerSizes.length,1]}getCodePosition(e){if(this.codeStartPos[e])return this.codeStartPos[e];let s=this.codeStartPos.length,r=this.codeStartPos[s-1];for(let n=s;n<=e;n++)r+=this.codeSizes[n-1],this.codeStartPos[n]=r;return r}getSectionFromProgramCounter(e){let s=this.codeSizes.length-1,n=this.getCodePosition(s)+this.codeSizes[s];if(e<0||e>n)throw p("program counter out of bounds");this.codeStartPos.length<this.codeSizes.length&&this.getCodePosition(this.codeSizes.length-1);for(let i=0;i<this.codeSizes.length;i++)if(e<this.codeStartPos[i]+this.codeSizes[i])return i;throw p(`Invalid program counter value: ${e}`)}},Iu=class{constructor(e,s,r=Is.Default,n=!1){let i=new Dc(e),o=[];for(let d=0;d<s.typeSize/4;d++){let h=i.readUint(M.INPUTS),b=i.readUint(M.OUTPUTS),g=i.readUint16(M.MAX_STACK_HEIGHT);d===0&&(h!==0&&de(M.CODE0_INPUTS),b!==128&&de(M.CODE0_OUTPUTS)),h>127&&de(M.MAX_INPUTS,d,h),b>128&&de(M.MAX_OUTPUTS,d,b),g>1023&&de(M.MAX_STACK_HEIGHT_LIMIT,d,g),o.push({inputs:h,outputs:b,maxStackHeight:g})}let a=i.getPtr(),c=[];for(let[d,h]of s.codeSizes.entries())try{let b=i.readBytes(h);c.push(b)}catch{de(M.CODE_SECTION,d)}let f=e.slice(a,i.getPtr()),u=[];for(let[d,h]of s.containerSizes.entries())try{let b=i.readBytes(h);u.push(b)}catch{de(M.CONTAINER_SECTION,d)}let l;r!==Is.Initmode&&!n?(l=i.readBytes(s.dataSize,M.DATA_SECTION),r===Is.Default?i.isAtEnd()||de(M.DANGLING_BYTES):this.txCallData=i.readRemainder()):(l=i.readRemainder(),l.length>s.dataSize&&de(M.DANGLING_BYTES)),this.typeSections=o,this.codeSections=c,this.containerSections=u,this.entireCode=f,this.dataSection=l,this.buffer=e}sections(){return[this.typeSections,this.codeSections,this.dataSection]}size(){return{typeSize:this.typeSections.length,codeSize:this.codeSections.length,dataSize:this.dataSection.length}}sectionSizes(){return[this.typeSections.map(()=>4),this.codeSections.map(e=>e.length),this.dataSection.length]}},_n=class{constructor(e,s=Is.Default,r=!1){this.eofMode=s,this.header=new Au(e),this.body=new Iu(e.slice(this.header.buffer.length),this.header,s,r),this.buffer=e}};function Fc(t,e,s=As.RuntimeCode,r=Is.Default){let n=new _n(t,r,s===As.DeploymentCode),i=ep(n,e,s);for(let o=0;o<n.body.containerSections.length;o++){let a=n.body.containerSections[o],c=i.get(o);Fc(a,e,c)}return n}var Mc="EVMError",$2={OUT_OF_GAS:"out of gas",CODESTORE_OUT_OF_GAS:"code store out of gas",CODESIZE_EXCEEDS_MAXIMUM:"code size to deposit exceeds maximum code size",STACK_UNDERFLOW:"stack underflow",STACK_OVERFLOW:"stack overflow",INVALID_JUMP:"invalid JUMP",INVALID_OPCODE:"invalid opcode",OUT_OF_RANGE:"value out of range",REVERT:"revert",STATIC_STATE_CHANGE:"static state change",INTERNAL_ERROR:"internal error",CREATE_COLLISION:"create collision",STOP:"stop",REFUND_EXHAUSTED:"refund exhausted",VALUE_OVERFLOW:"value overflow",INSUFFICIENT_BALANCE:"insufficient balance",INVALID_BYTECODE_RESULT:"invalid bytecode deployed",INITCODE_SIZE_VIOLATION:"initcode exceeds max initcode size",INVALID_INPUT_LENGTH:"invalid input length",INVALID_EOF_FORMAT:"invalid EOF format",BLS_12_381_INVALID_INPUT_LENGTH:"invalid input length",BLS_12_381_POINT_NOT_ON_CURVE:"point not on curve",BLS_12_381_INPUT_EMPTY:"input is empty",BLS_12_381_FP_NOT_IN_FIELD:"fp point not in field",BN254_FP_NOT_IN_FIELD:"fp point not in field",INVALID_COMMITMENT:"kzg commitment does not match versioned hash",INVALID_INPUTS:"kzg inputs invalid",INVALID_PROOF:"kzg proof invalid"},E=class{constructor(e){this.error=e,this.errorType=Mc}};E.errorMessages=$2;var wf=Ft(zt(),1);var ba=H0,ku=se("0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"),Tu=se("0xcc16f5dbb4873280815c1ee09dbd06736cffcc184412cf7a71a0fdb75d397ca5");function Su(t,e,s){let r=Q(t.bytes,32),n=Q(e.bytes,32),i=Q(ce(s),32);return[ba,[ku,r,n],i]}function tp(t,e){let s=Q(t.bytes,32),r=Q(ce(e),32);return[ba,[Tu,s],r]}function qt(t,e){return t.param("costPerStateByte")}function sp(t,e,s,r){let n=e.getIntrinsicGas();return t.isActivatedEIP(8037)?{intrinsicRegular:n,intrinsicState:m}:{intrinsicRegular:n,intrinsicState:m}}function Pu(t,e,s,r,n){let i=s>r?s-r:m,o=s>n?s-n:m;return(t<e?t:e)>i||t>o}var xo=new Uint8Array([239,0]),rp=Me(xo);function Fr(t){let e=t.subarray(0,xo.length);return Y(xo,e)}var zu=Ft(zt(),1);function np(t,e=Is.Default){t.env.eof={container:new _n(t.code,e),eofRunState:{returnStack:[]}},t.env.eof.container.body.txCallData!==void 0&&(t.env.callData=t.env.eof.container.body.txCallData);let s=t.env.eof.container.header.getCodePosition(0);t.programCounter=s}var V2=(t,e)=>{let s=t%e;return s===0?t:t+e-s},Cu=8192,Hc=class{constructor(){this._store=new Uint8Array(Cu)}extend(e,s){if(s===0)return;let n=V2(e+s,32)-this._store.length;if(n>0){let i=Math.ceil(n/Cu)*Cu;this._store=ge(this._store,new Uint8Array(i))}}write(e,s,r){if(s!==0){if(this.extend(e,s),r.length!==s)throw p("Invalid value size");if(e+s>this._store.length)throw p("Value exceeds memory capacity");this._store.set(r,e)}}read(e,s,r){this.extend(e,s);let n=this._store.subarray(e,e+s);if(r===!0)return n;let i=new Uint8Array(s);return i.set(n),i}};var An={value:m,caller:Gt(),data:new Uint8Array(0),depth:0,isStatic:!1,isCompiled:!1,delegatecall:!1,gasRefund:m},Gs=class{constructor(e){if(this.to=e.to,this.value=e.value??An.value,this.caller=e.caller??An.caller,this.gasLimit=e.gasLimit,this.data=e.data??An.data,this.eofCallData=e.eofCallData,this.depth=e.depth??An.depth,this.code=e.code,this._codeAddress=e.codeAddress,this.isStatic=e.isStatic??An.isStatic,this.isCompiled=e.isCompiled??An.isCompiled,this.salt=e.salt,this.selfdestruct=e.selfdestruct,this.createdAddresses=e.createdAddresses,this.delegatecall=e.delegatecall??An.delegatecall,this.gasRefund=e.gasRefund??An.gasRefund,this.blobVersionedHashes=e.blobVersionedHashes,this.accessWitness=e.accessWitness,this.value<0)throw p(`value field cannot be negative, received ${this.value}`)}get codeAddress(){let e=this._codeAddress??this.to;if(!e)throw p("Missing codeAddress");return e}};function wo(t,e,s,r=!0,n=!1){if(!s.isActivatedEIP(2929))return m;if(!t.interpreter.journal.isWarmedAddress(e)){if(r&&!s.isActivatedEIP(7864))return s.param("coldaccountaccessGas");if(r&&s.isActivatedEIP(7864))return s.param("warmstoragereadGas")}else if(r&&!n)return s.param("warmstoragereadGas");return m}function mi(t,e){t.interpreter.journal.isWarmedAddress(e)||t.interpreter.journal.addWarmedAddress(e)}function Mr(t,e,s){if(s.isActivatedEIP(7928)){let r=I(e);t.interpreter._evm.blockLevelAccessList?.addAddress(r)}}function Us(t,e,s,r=!0,n=!1){if(!s.isActivatedEIP(2929))return m;let i=wo(t,e,s,r,n);return mi(t,e),i}function vu(t,e,s,r,n=!0){if(!r.isActivatedEIP(2929))return m;let i=t.interpreter.getAddress().bytes;if(!t.interpreter.journal.isWarmedStorage(i,e)){if(t.interpreter.journal.addWarmedStorage(i,e),n&&!(r.isActivatedEIP(6800)||r.isActivatedEIP(7864)))return r.param("coldsloadGas")}else if(n&&(!s||r.isActivatedEIP(6800)||r.isActivatedEIP(7864)))return r.param("warmstoragereadGas");return m}function $c(t,e,s,r,n){if(!n.isActivatedEIP(2929))return s;let i=t.interpreter.getAddress().bytes,o=n.param("warmstoragereadGas"),a=n.param("coldsloadGas");if(t.interpreter.journal.isWarmedStorage(i,e))switch(r){case"noop":return o;case"initRefund":return n.param("sstoreInitEIP2200Gas")-o;case"cleanRefund":return n.param("sstoreResetGas")-a-o}return s}var z2=(le<<fc)-le;function Hr(t,e){let s=t%e;return s<m&&(s=e+s),s}function $r(t){return BigInt.asIntN(256,t)}function Lu(t){return BigInt.asUintN(256,t)}var ip=BigInt(1157920892373162e62);function op(t,e){let s=le;for(;e>m;)e%lt!==m&&(s=s*t%ip),t=t*t%ip,e=e/lt;return s}function Xe(t){let e=t&z2;return sm(e)}function pi(t){return Y(t,new Uint8Array(t.length))?new Uint8Array(0):Q(t,32)}function re(t){throw new E(t)}function Vc(t){let e=t.code[t.programCounter]??0;return t.programCounter++,e}function ya(t){let e=t.interpreter._evm.common.customCrypto.keccak256??Me,s=I(e(t.interpreter.getCode())),r=t.interpreter.getAddress().toString(),n=t.programCounter-1;return`${s}/${r}:${n}`}function Ks(t,e){let s=t/e;return Hr(t,e)===m?s:s<m?s-le:s+le}function gi(t,e,s){let r=BigInt(t.length);e>r&&(e=r);let n=e+s;return n>r&&(n=r),t=t.subarray(Number(e),Number(n)),t=ut(t,Number(s)),t}function ap(t,e){switch(e){case"LOG":e+=t-160;break;case"PUSH":e+=t-95;break;case"DUP":e+=t-127;break;case"SWAP":e+=t-143;break}return e}function Ou(t,e){return t.validJumps[e]===1}function bi(t,e,s,r){if(r.gteHardfork(v.TangerineWhistle)){let n=e-e/sn;return t>n?n:t}else return t}function it(t,e,s,r){if(s===m)return m;let n=Ks(e+s,nt);if(n<=t.memoryWordCount)return m;let i=n,o=r.param("memoryGas"),a=r.param("quadCoefficientDivGas"),c=i*o+i*i/a;if(c>t.highestMemCost){let f=t.highestMemCost;t.highestMemCost=c,c-=f}return t.memoryWordCount=n,c}function yi(t,e,s){let r=t.interpreter.getReturnData();if(r.length>0){let n=Number(e),i=Number(s);BigInt(r.length)<i&&(i=r.length);let o=gi(r,m,BigInt(i));t.memory.extend(n,i),t.memory.write(n,i,o)}}function cp(t,e,s,r){if(s.length===0&&e.length===0||s.length>0&&e.length>0)return r.param("sstoreResetGas");if(s.length===0&&e.length>0){let n=r.param("sstoreResetGas");return t.interpreter.refundGas(r.param("sstoreRefundGas"),"updateSstoreGas"),n}else return r.param("sstoreSetGas")}function fp(t,e,s=m){let r=t.interpreter.getGasLeft(),n=t.interpreter._evm.stateGasReservoir;return e+s<=r+n}function dp(t,e){if(!t.isActivatedEIP(8037))return m;let s=t.param("stateBytesPerNewAccount"),r=e.env.block.header.gasLimit,n=qt(t,r);return s*n}async function qc(t,e,s){if(!e.isActivatedEIP(8037))return m;let r=await t.stateManager.getAccount(new ve(s));return r!==void 0&&!r.isEmpty()?m:dp(e,t)}function Nu(t,e,s){e.isActivatedEIP(7928)&&s>t.interpreter.getGasLeft()&&re(E.errorMessages.OUT_OF_GAS)}function up(t,e,s){return t.eip7928PostTargetCallOog={outOffset:e,outLength:s},t.interpreter._evm.eip7928CallPostTargetOog=!0,t.interpreter.getGasLeft()}function zc(t,e,s){re(E.errorMessages.OUT_OF_GAS)}function Ru(t,e,s,r){return e.isActivatedEIP(7928)||re(E.errorMessages.OUT_OF_GAS),up(t,s,r)}function lp(t){let e=t.eip7928PostTargetCallOog;e!==void 0&&(t.eip7928PostTargetCallOog=void 0,yi(t,e.outOffset,e.outLength),re(E.errorMessages.OUT_OF_GAS))}async function q2(t,e,s){let r=!1;if(e.gteHardfork(v.SpuriousDragon)){let n=await t.stateManager.getAccount(s);(n===void 0||n.isEmpty())&&(r=!0)}else await t.stateManager.getAccount(s)===void 0&&(r=!0);return r?{regular:e.param("callNewAccountGas"),state:dp(e,t),createsNewAccount:!0}:{regular:m,state:m,createsNewAccount:!1}}function K2(t,e,s){s.isActivatedEIP(2929)&&mi(t,e.bytes),Mr(t,e.bytes,s)}function j2(t,e,s,r,n,i,o){let a=bi(r,t.interpreter.getGasLeft()-s,t,e);return e.isActivatedEIP(7928)&&!fp(t,s,n)?up(t,i,o):a>t.interpreter.getGasLeft()-s||s>t.interpreter.getGasLeft()?Ru(t,e,i,o):(e.isActivatedEIP(8037)&&n>m&&t.interpreter.chargeStateGas(n,"CALL pre-charge new_account"),t.lastCallNewAccountStateGas=e.isActivatedEIP(8037)?n:m,t.messageGasLimit=a,s)}async function xa(t,e,s,r){let{currentGasLimit:n,toAddress:i,value:o,inOffset:a,inLength:c,outOffset:f,outLength:u,includeValueTransfer:l,includeNewAccountPostCheck:d,eip7702GetAccessCost:h,eip7702WarmAddress:b}=r;e+=it(t,a,c,s),e+=it(t,f,u,s),Nu(t,s,e);let g=!0;if((s.isActivatedEIP(6800)||s.isActivatedEIP(7864))&&t.interpreter._evm.getPrecompile(i)===void 0){let _=t.env.accessWitness.readAccountBasicData(i);if(l&&o!==m){let R=t.interpreter.getAddress();e+=t.env.accessWitness.writeAccountBasicData(R),e+=t.env.accessWitness.writeAccountBasicData(i)}e+=_,g=_===m}s.isActivatedEIP(2929)&&(e+=wo(t,i.bytes,s,g));let y=m;l&&o!==m&&!s.isActivatedEIP(6800)&&!s.isActivatedEIP(7864)&&(y=s.param("callValueTransferGas")),Nu(t,s,e+y),K2(t,i,s),e+=y;let w=m;if(d&&(o!==m||!s.gteHardfork(v.SpuriousDragon))){let{regular:_,state:R}=await q2(t,s,i);e+=_,w=R}if(s.isActivatedEIP(7702)){let{gas:_,delegationAddress:R}=await h(t,s,i,g);if(e+=_,R!==null)if(s.isActivatedEIP(7928)){if(e>t.interpreter.getGasLeft())return Ru(t,s,f,u);b(t,R),Mr(t,R,s)}else b(t,R)}return j2(t,s,e,n,w,f,u)}async function Gu(t,e,s,r,n){let{offset:i,length:o,salt:a,extraPreTargetGas:c=m,preChargeLabel:f}=r;s.isActivatedEIP(3860)&&o>Number(s.param("maxInitCodeSize"))&&!t.interpreter._evm.allowUnlimitedInitCodeSize&&re(E.errorMessages.INITCODE_SIZE_VIOLATION),e+=it(t,i,o,s),s.isActivatedEIP(3860)&&(e+=(o+vr)/nt*s.param("initCodeWordGas")),e+=c,Nu(t,s,e);let u=new Uint8Array(0);o!==m&&(u=t.memory.read(Number(i),Number(o),!0));let l=await n(t,u,a),d=await qc(t,s,l);if(s.isActivatedEIP(2929)&&!s.isActivatedEIP(8038)&&mi(t,l),s.isActivatedEIP(2929)&&(e+=Us(t,t.interpreter.getAddress().bytes,s,!1)),s.isActivatedEIP(8037)){if(!fp(t,e,d))return Mr(t,l,s),t.lastCreateNewAccountStateGas=m,zc(t,s,e);if(e>t.interpreter.getGasLeft())return Mr(t,l,s),t.lastCreateNewAccountStateGas=m,zc(t,s,e);e>m&&(t.interpreter.useGas(e,f),e=m),d>m&&t.interpreter.chargeStateGas(d,`${f} new_account`),t.lastCreateNewAccountStateGas=d}else if(e>t.interpreter.getGasLeft())return Mr(t,l,s),zc(t,s,e);t.interpreter.isStatic()&&re(E.errorMessages.STATIC_STATE_CHANGE);let h=BigInt(t.interpreter.getGasLeft())-e;return h=bi(h,h,t,s),e>t.interpreter.getGasLeft()?(Mr(t,l,s),zc(t,s,e)):(t.messageGasLimit=h,e)}function Uu(t){return t<=90||t>=128}function Du(t){return Uu(t)||re(E.errorMessages.INVALID_OPCODE),t+145&255}function Fu(t){return t<=81||t>=128}function hp(t){Fu(t)||re(E.errorMessages.INVALID_OPCODE);let e=t^143,s=e>>4&15,r=e&15;return s<r?[s+1,r+1]:[r+1,29-s]}var yr=new Map([[0,function(){re(E.errorMessages.STOP)}],[1,function(t){let[e,s]=t.stack.popN(2),r=Hr(e+s,Zo);t.stack.push(r)}],[2,function(t){let[e,s]=t.stack.popN(2),r=Hr(e*s,Zo);t.stack.push(r)}],[3,function(t){let[e,s]=t.stack.popN(2),r=Hr(e-s,Zo);t.stack.push(r)}],[4,function(t){let[e,s]=t.stack.popN(2),r;s===m?r=m:r=Hr(e/s,Zo),t.stack.push(r)}],[5,function(t){let[e,s]=t.stack.popN(2),r;s===m?r=m:r=Lu($r(e)/$r(s)),t.stack.push(r)}],[6,function(t){let[e,s]=t.stack.popN(2),r;s===m?r=s:r=Hr(e,s),t.stack.push(r)}],[7,function(t){let[e,s]=t.stack.popN(2),r;s===m?r=s:r=$r(e)%$r(s),t.stack.push(Lu(r))}],[8,function(t){let[e,s,r]=t.stack.popN(3),n;r===m?n=m:n=Hr(e+s,r),t.stack.push(n)}],[9,function(t){let[e,s,r]=t.stack.popN(3),n;r===m?n=m:n=Hr(e*s,r),t.stack.push(n)}],[10,function(t){let[e,s]=t.stack.popN(2);if(e===lt)switch(s){case Jo:t.stack.push(q0);return;case fc:t.stack.push(K0);return;case z0:t.stack.push(j0);return}if(s===m){t.stack.push(le);return}if(e===m){t.stack.push(e);return}let r=op(e,s);t.stack.push(r)}],[11,function(t){let[e,s]=t.stack.popN(2);if(e<vr){let r=e*Vs+Wi,n=(le<<r)-le;s>>r&le?s=s|BigInt.asUintN(256,~n):s=s&n}t.stack.push(s)}],[16,function(t){let[e,s]=t.stack.popN(2),r=e<s?le:m;t.stack.push(r)}],[17,function(t){let[e,s]=t.stack.popN(2),r=e>s?le:m;t.stack.push(r)}],[18,function(t){let[e,s]=t.stack.popN(2),r=$r(e)<$r(s)?le:m;t.stack.push(r)}],[19,function(t){let[e,s]=t.stack.popN(2),r=$r(e)>$r(s)?le:m;t.stack.push(r)}],[20,function(t){let[e,s]=t.stack.popN(2),r=e===s?le:m;t.stack.push(r)}],[21,function(t){let s=t.stack.pop()===m?le:m;t.stack.push(s)}],[22,function(t){let[e,s]=t.stack.popN(2),r=e&s;t.stack.push(r)}],[23,function(t){let[e,s]=t.stack.popN(2),r=e|s;t.stack.push(r)}],[24,function(t){let[e,s]=t.stack.popN(2),r=e^s;t.stack.push(r)}],[25,function(t){let e=t.stack.pop(),s=BigInt.asUintN(256,~e);t.stack.push(s)}],[26,function(t){let[e,s]=t.stack.popN(2);if(e>nt){t.stack.push(m);return}let r=s>>(vr-e)*Vs&cc;t.stack.push(r)}],[27,function(t){let[e,s]=t.stack.popN(2);if(e>Zi){t.stack.push(m);return}let r=s<<e&ac;t.stack.push(r)}],[28,function(t){let[e,s]=t.stack.popN(2);if(e>256){t.stack.push(m);return}let r=s>>e;t.stack.push(r)}],[29,function(t){let[e,s]=t.stack.popN(2),r,i=BigInt.asIntN(256,s)<0;if(e>256){i?r=ac:r=m,t.stack.push(r);return}let o=s>>e;if(i){let a=cc-e,c=ac>>a<<a;r=o|c}else r=o;t.stack.push(r)}],[30,function(t){let e=t.stack.pop();if(e===m){t.stack.push(Zi);return}let r=256-e.toString(2).length;t.stack.push(BigInt(r))}],[32,function(t,e){let[s,r]=t.stack.popN(2),n=new Uint8Array(0);r!==m&&(n=t.memory.read(Number(s),Number(r)));let i=BigInt(I((e.customCrypto.keccak256??Me)(n)));t.stack.push(i)}],[48,function(t){let e=G(t.interpreter.getAddress().bytes);t.stack.push(e)}],[49,async function(t){let e=t.stack.pop(),s=Xe(e),r=await t.interpreter.getExternalBalance(s);t.stack.push(r)}],[50,function(t){t.stack.push(t.interpreter.getTxOrigin())}],[51,function(t){t.stack.push(t.interpreter.getCaller())}],[52,function(t){t.stack.push(t.interpreter.getCallValue())}],[53,function(t){let e=t.stack.pop();if(e>t.interpreter.getCallDataSize()){t.stack.push(m);return}let s=Number(e),r=t.interpreter.getCallData().subarray(s,s+32);r=r.length?r:Uint8Array.from([0]);let n=G(r);r.length<32&&(n=n<<Vs*BigInt(32-r.length)),t.stack.push(n)}],[54,function(t){let e=t.interpreter.getCallDataSize();t.stack.push(e)}],[55,function(t){let[e,s,r]=t.stack.popN(3);if(r!==m){let n=gi(t.interpreter.getCallData(),s,r),i=Number(e),o=Number(r);t.memory.write(i,o,n)}}],[56,function(t){t.stack.push(t.interpreter.getCodeSize())}],[57,function(t){let[e,s,r]=t.stack.popN(3);if(r!==m){let n=gi(t.interpreter.getCode(),s,r),i=Number(e),o=Number(r);t.memory.write(i,o,n)}}],[59,async function(t){let e=t.stack.pop(),s=Xe(e);t.interpreter._evm.common.isActivatedEIP(7928)&&t.interpreter._evm.blockLevelAccessList?.addAddress(s.toString());let r=await t.stateManager.getCode(s);if(Fr(r)){t.stack.push(BigInt(xo.length));return}let n=BigInt(r.length);t.stack.push(n)}],[60,async function(t){let[e,s,r,n]=t.stack.popN(4),i=Xe(e);if(t.interpreter._evm.common.isActivatedEIP(7928)&&t.interpreter._evm.blockLevelAccessList?.addAddress(i.toString()),n!==m){let o=await t.stateManager.getCode(i);Fr(o)&&(o=xo);let a=gi(o,r,n),c=Number(s),f=Number(n);t.memory.write(c,f,a)}}],[63,async function(t){let e=t.stack.pop(),s=Xe(e);t.interpreter._evm.common.isActivatedEIP(7928)&&t.interpreter._evm.blockLevelAccessList?.addAddress(s.toString());let r=await t.stateManager.getCode(s);if(Fr(r)){t.stack.push(G(rp));return}let n=await t.stateManager.getAccount(s);if(!n||n.isEmpty()){t.stack.push(m);return}t.stack.push(BigInt(I(n.codeHash)))}],[61,function(t){t.stack.push(t.interpreter.getReturnDataSize())}],[62,function(t){let[e,s,r]=t.stack.popN(3);if(r!==m){let n=gi(t.interpreter.getReturnData(),s,r),i=Number(e),o=Number(r);t.memory.write(i,o,n)}}],[58,function(t){t.stack.push(t.interpreter.getTxGasPrice())}],[64,async function(t,e){let s=t.stack.pop();if(e.isActivatedEIP(7709)){if(s>=t.interpreter.getBlockNumber()){t.stack.push(m);return}let r=t.interpreter.getBlockNumber()-s;if(r>Zi||r<=m){t.stack.push(m);return}let n=new ve(tn(e.param("historyStorageAddress"))),i=e.param("historyServeWindow"),o=Q(ce(s%i),32);if(e.isActivatedEIP(6800)||e.isActivatedEIP(7864)){let c=t.env.accessWitness.readAccountStorage(n,s);t.interpreter.useGas(c,"BLOCKHASH")}let a=await t.stateManager.getStorage(n,o);t.stack.push(G(a))}else{let r=t.interpreter.getBlockNumber()-s;if(r>Zi||r<=m){t.stack.push(m);return}let n=await t.blockchain.getBlock(Number(s));t.stack.push(G(n.hash()))}}],[65,function(t){t.stack.push(t.interpreter.getBlockCoinbase())}],[66,function(t){t.stack.push(t.interpreter.getBlockTimestamp())}],[67,function(t){t.stack.push(t.interpreter.getBlockNumber())}],[68,function(t,e){e.isActivatedEIP(4399)?t.stack.push(t.interpreter.getBlockPrevRandao()):t.stack.push(t.interpreter.getBlockDifficulty())}],[69,function(t){t.stack.push(t.interpreter.getBlockGasLimit())}],[75,function(t){t.stack.push(t.interpreter.getBlockSlotNumber())}],[70,function(t){t.stack.push(t.interpreter.getChainId())}],[71,function(t){t.stack.push(t.interpreter.getSelfBalance())}],[72,function(t){t.stack.push(t.interpreter.getBlockBaseFee())}],[73,function(t){let e=t.stack.pop();t.env.blobVersionedHashes.length>Number(e)?t.stack.push(BigInt(t.env.blobVersionedHashes[Number(e)])):t.stack.push(m)}],[74,function(t){t.stack.push(t.interpreter.getBlobBaseFee())}],[80,function(t){t.stack.pop()}],[81,function(t){let e=t.stack.pop(),s=t.memory.read(Number(e),32,!0);t.stack.push(G(s))}],[82,function(t){let[e,s]=t.stack.popN(2),r=Q(ce(s),32),n=Number(e);t.memory.write(n,32,r)}],[83,function(t){let[e,s]=t.stack.popN(2),r=ce(s&cc),n=Number(e);t.memory.write(n,1,r)}],[84,async function(t){let e=t.stack.pop(),s=Q(ce(e),32),r=await t.interpreter.storageLoad(s),n=r.length?G(r):m;t.stack.push(n)}],[85,async function(t){let[e,s]=t.stack.popN(2),r=Q(ce(e),32),n;s===m?n=Uint8Array.from([]):n=ce(s);let i=t.interpreter._evm.common,o=!1,a=!1,c=s===m;if(i.isActivatedEIP(8037)){let f=await t.interpreter.storageLoad(r,!1,!1),u=await t.interpreter.storageLoad(r,!0,!1);a=f.length===0,o=u.length===0}if(await t.interpreter.storageStore(r,n),i.isActivatedEIP(8037)&&o){let f=i.param("stateBytesPerStorageSet"),u=qt(i,t.env.block.header.gasLimit),l=f*u;if(a&&!c){t.interpreter.chargeStateGas(l,"SSTORE");let d=t.interpreter.getAddress().toString(),h=t.interpreter._evm,b=h.createdAccountStateGas.get(d)??m;h.createdAccountStateGas.set(d,b+l)}else if(!a&&c){t.interpreter.creditStateGasRefund(l,"SSTORE clear");let d=t.interpreter.getAddress().toString(),h=t.interpreter._evm,b=h.createdAccountStateGas.get(d)??m,g=b>l?b-l:m;h.createdAccountStateGas.set(d,g)}}}],[86,function(t){let e=t.stack.pop();e>t.interpreter.getCodeSize()&&re(E.errorMessages.INVALID_JUMP+" at "+ya(t));let s=Number(e);Ou(t,s)||re(E.errorMessages.INVALID_JUMP+" at "+ya(t)),t.programCounter=s}],[87,function(t){let[e,s]=t.stack.popN(2);if(s!==m){e>t.interpreter.getCodeSize()&&re(E.errorMessages.INVALID_JUMP+" at "+ya(t));let r=Number(e);Ou(t,r)||re(E.errorMessages.INVALID_JUMP+" at "+ya(t)),t.programCounter=r}}],[88,function(t){t.stack.push(BigInt(t.programCounter-1))}],[89,function(t){t.stack.push(t.memoryWordCount*nt)}],[90,function(t){t.stack.push(t.interpreter.getGasLeft())}],[91,function(){}],[92,function(t){let e=t.stack.pop(),s=Q(ce(e),32),r=t.interpreter.transientStorageLoad(s),n=r.length?G(r):m;t.stack.push(n)}],[93,function(t){t.interpreter.isStatic()&&re(E.errorMessages.STATIC_STATE_CHANGE);let[e,s]=t.stack.popN(2),r=Q(ce(e),32),n;s===m?n=Uint8Array.from([]):n=ce(s),t.interpreter.transientStorageStore(r,n)}],[94,function(t){let[e,s,r]=t.stack.popN(3),n=t.memory.read(Number(s),Number(r),!0);t.memory.write(Number(e),Number(r),n)}],[95,function(t){t.stack.push(m)}],[96,function(t,e){let s=t.opCode-95;if((e.isActivatedEIP(6800)||e.isActivatedEIP(7864))&&t.env.chargeCodeAccesses===!0){let r=t.interpreter.getAddress(),n=Math.min(t.code.length,t.programCounter+1),i=Math.min(t.code.length,n+s-1),o=t.env.accessWitness.readAccountCodeChunks(r,n,i);t.interpreter.useGas(o,"PUSH")}if(!t.shouldDoJumpAnalysis)t.stack.push(t.cachedPushes[t.programCounter]),t.programCounter+=s;else{let r=t.code.subarray(t.programCounter,t.programCounter+s);r.length<s&&(r=ut(r,s)),t.programCounter+=s,t.stack.push(G(r))}}],[128,function(t){let e=t.opCode-127;t.stack.dup(e)}],[144,function(t){let e=t.opCode-143;t.stack.swap(e)}],[160,function(t){let[e,s]=t.stack.popN(2),r=t.opCode-160,i=t.stack.popN(r).map(function(a){return Q(ce(a),32)}),o=new Uint8Array(0);s!==m&&(o=t.memory.read(Number(e),Number(s))),t.interpreter.log(o,r,i)}],[208,function(t){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let e=t.stack.pop();if(e>t.env.eof.container.body.dataSection.length){t.stack.push(m);return}let s=Number(e),r=t.env.eof.container.body.dataSection.subarray(s,s+32);r=r.length?r:Uint8Array.from([0]);let n=G(r);r.length<32&&(n=n<<Vs*BigInt(32-r.length)),t.stack.push(n)}],[209,function(t){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let e=Number(G(t.code.subarray(t.programCounter,t.programCounter+2))),s=G(t.env.eof.container.body.dataSection.subarray(e,e+32));t.stack.push(s),t.programCounter+=2}],[210,function(t){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE),t.stack.push(BigInt(t.env.eof.container.body.dataSection.length))}],[211,function(t){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let[e,s,r]=t.stack.popN(3);if(r!==m){let n=gi(t.env.eof.container.body.dataSection,s,r),i=Number(e),o=Number(r);t.memory.write(i,o,n)}}],[224,function(t){if(t.env.eof===void 0)re(E.errorMessages.INVALID_OPCODE);else{let e=t.env.code,s=new DataView(e.buffer).getInt16(t.programCounter);t.programCounter+=2+s}}],[225,function(t){if(t.env.eof===void 0)re(E.errorMessages.INVALID_OPCODE);else{if(t.stack.pop()>0){let s=t.env.code,r=new DataView(s.buffer).getInt16(t.programCounter);t.programCounter+=r}t.programCounter+=2}}],[226,function(t){if(t.env.eof===void 0)re(E.errorMessages.INVALID_OPCODE);else{let e=t.env.code,s=e[t.programCounter],r=(s+1)*2;t.programCounter+=1;let n=t.stack.pop();if(n<=s){let i=new DataView(e.buffer).getInt16(t.programCounter+Number(n)*2);t.programCounter+=r+i}else t.programCounter+=r}}],[227,function(t){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let e=or(t.code.slice(t.programCounter,t.programCounter+2)),s=t.stack.length,r=t.env.eof.container.body.typeSections[e];s>1024-r.maxStackHeight+r.inputs&&re(M.STACK_OVERFLOW),t.env.eof.eofRunState.returnStack.length>=1024&&re(M.RETURN_STACK_OVERFLOW),t.env.eof?.eofRunState.returnStack.push(t.programCounter+2),t.programCounter=t.env.eof.container.header.getCodePosition(e)}],[228,function(t){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let e=t.env.eof.eofRunState.returnStack.pop();e===void 0&&re(M.RETF_NO_RETURN),t.programCounter=e}],[229,function(t){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let e=or(t.code.slice(t.programCounter,t.programCounter+2)),s=t.stack.length,r=t.env.eof.container.body.typeSections[e];s>1024-r.maxStackHeight+r.inputs&&re(M.STACK_OVERFLOW),t.programCounter=t.env.eof.container.header.getCodePosition(e)}],[230,function(t,e){e.isActivatedEIP(8024)||re(E.errorMessages.INVALID_OPCODE);let s=Vc(t),r=Du(s);t.stack.dup(r)}],[231,function(t,e){e.isActivatedEIP(8024)||re(E.errorMessages.INVALID_OPCODE);let s=Vc(t),r=Du(s);t.stack.swap(r)}],[232,function(t,e){e.isActivatedEIP(8024)||re(E.errorMessages.INVALID_OPCODE);let s=Vc(t),[r,n]=hp(s);t.stack.exchange(r,n)}],[236,async function(t){if(t.env.eof===void 0)re(E.errorMessages.INVALID_OPCODE);else{t.interpreter.isStatic()&&re(E.errorMessages.STATIC_STATE_CHANGE);let e=t.env.code[t.programCounter],s=t.env.eof.container.body.containerSections[e],[r,n,i,o]=t.stack.popN(4),a=t.messageGasLimit;t.messageGasLimit=void 0;let c=new Uint8Array(0);o!==m&&(c=t.memory.read(Number(i),Number(o),!0)),t.programCounter++;let f=await t.interpreter.eofcreate(a,r,s,Q(ce(n),32),c);t.stack.push(f)}}],[238,async function(t){if(t.env.eof===void 0)re(E.errorMessages.INVALID_OPCODE);else{let e=t.env.code[t.programCounter],s=t.env.eof.container.body.containerSections[e],r=new _n(s,Is.Initmode),[n,i]=t.stack.popN(2),o=new Uint8Array(0);i!==m&&(o=t.memory.read(Number(n),Number(i)));let a=r.header.dataSize,f=r.body.dataSection.length+Number(i);f<a&&re(M.INVALID_RETURN_CONTRACT_DATA_SIZE),f>65535&&re(E.errorMessages.OUT_OF_GAS);let u=Q(ce(BigInt(f)),2),l=r.header.dataSizePtr;s[l]=u[0],s[l+1]=u[1];let d=ge(s,o);t.interpreter.finish(d)}}],[240,async function(t,e){let[s,r,n]=t.stack.popN(3);e.isActivatedEIP(3860)&&n>Number(e.param("maxInitCodeSize"))&&!t.interpreter._evm.allowUnlimitedInitCodeSize&&re(E.errorMessages.INITCODE_SIZE_VIOLATION);let i=t.messageGasLimit;if(t.messageGasLimit=void 0,t.eip7928PostTargetCreateOog===!0){t.eip7928PostTargetCreateOog=!1,t.stack.push(m);return}let o=new Uint8Array(0);if(n!==m&&(o=t.memory.read(Number(r),Number(n),!0)),Fr(o)){t.stack.push(m);return}let a=await t.interpreter.create(i,s,o);t.stack.push(a)}],[245,async function(t,e){t.interpreter.isStatic()&&re(E.errorMessages.STATIC_STATE_CHANGE);let[s,r,n,i]=t.stack.popN(4);e.isActivatedEIP(3860)&&n>Number(e.param("maxInitCodeSize"))&&!t.interpreter._evm.allowUnlimitedInitCodeSize&&re(E.errorMessages.INITCODE_SIZE_VIOLATION);let o=t.messageGasLimit;if(t.messageGasLimit=void 0,t.eip7928PostTargetCreateOog===!0){t.eip7928PostTargetCreateOog=!1,t.stack.push(m);return}let a=new Uint8Array(0);if(n!==m&&(a=t.memory.read(Number(r),Number(n),!0)),Fr(a)){t.stack.push(m);return}let c=await t.interpreter.create2(o,s,a,Q(ce(i),32));t.stack.push(c)}],[241,async function(t,e){let[s,r,n,i,o,a,c]=t.stack.popN(7),f=Xe(r),u=new Uint8Array(0);o!==m&&(u=t.memory.read(Number(i),Number(o),!0));let l=t.messageGasLimit;if(t.messageGasLimit=void 0,n!==m){let h=e.param("callStipendGas");t.interpreter.addStipend(h),l+=h}let d=await t.interpreter.call(l,f,n,u);yi(t,a,c),t.stack.push(d)}],[242,async function(t,e){let[s,r,n,i,o,a,c]=t.stack.popN(7),f=Xe(r),u=t.messageGasLimit;if(t.messageGasLimit=void 0,n!==m){let h=e.param("callStipendGas");t.interpreter.addStipend(h),u+=h}let l=new Uint8Array(0);o!==m&&(l=t.memory.read(Number(i),Number(o),!0));let d=await t.interpreter.callCode(u,f,n,l);yi(t,a,c),t.stack.push(d)}],[244,async function(t){let e=t.interpreter.getCallValue(),[s,r,n,i,o,a]=t.stack.popN(6),c=Xe(r),f=new Uint8Array(0);i!==m&&(f=t.memory.read(Number(n),Number(i),!0));let u=t.messageGasLimit;t.messageGasLimit=void 0;let l=await t.interpreter.callDelegate(u,c,e,f);yi(t,o,a),t.stack.push(l)}],[247,function(t){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let e=t.stack.pop();if(e>t.interpreter.getReturnDataSize()){t.stack.push(m);return}let s=Number(e),r=t.interpreter.getReturnData().subarray(s,s+32);r=r.length?r:Uint8Array.from([0]);let n=G(r);r.length<32&&(n=n<<Vs*BigInt(32-r.length)),t.stack.push(n)}],[248,async function(t){if(t.env.eof===void 0)re(E.errorMessages.INVALID_OPCODE);else{let[e,s,r,n]=t.stack.popN(4),i=t.messageGasLimit;if(t.messageGasLimit=void 0,i===-le){t.stack.push(le),t.returnBytes=new Uint8Array(0);return}let o=Xe(e),a=new Uint8Array(0);r!==m&&(a=t.memory.read(Number(s),Number(r),!0));let c=await t.interpreter.call(i,o,n,a);t.stack.push(c)}}],[249,async function(t){if(t.env.eof===void 0)re(E.errorMessages.INVALID_OPCODE);else{let e=t.interpreter.getCallValue(),[s,r,n]=t.stack.popN(3),i=t.messageGasLimit;if(t.messageGasLimit=void 0,i===-le){t.stack.push(le),t.returnBytes=new Uint8Array(0);return}let o=Xe(s),a=await t.stateManager.getCode(o);if(!Fr(a)){t.stack.push(le),t.returnBytes=new Uint8Array(0);return}let c=new Uint8Array(0);n!==m&&(c=t.memory.read(Number(r),Number(n),!0));let f=await t.interpreter.callDelegate(i,o,e,c);t.stack.push(f)}}],[250,async function(t){let e=m,[s,r,n,i,o,a]=t.stack.popN(6),c=Xe(r),f=t.messageGasLimit;t.messageGasLimit=void 0;let u=new Uint8Array(0);i!==m&&(u=t.memory.read(Number(n),Number(i),!0));let l=await t.interpreter.callStatic(f,c,e,u);yi(t,o,a),t.stack.push(l)}],[251,async function(t){if(t.env.eof===void 0)re(E.errorMessages.INVALID_OPCODE);else{let e=m,[s,r,n]=t.stack.popN(3),i=t.messageGasLimit;if(t.messageGasLimit=void 0,i===-le){t.stack.push(le),t.returnBytes=new Uint8Array(0);return}let o=Xe(s),a=new Uint8Array(0);n!==m&&(a=t.memory.read(Number(r),Number(n),!0));let c=await t.interpreter.callStatic(i,o,e,a);t.stack.push(c)}}],[243,function(t){let[e,s]=t.stack.popN(2),r=new Uint8Array(0);s!==m&&(r=t.memory.read(Number(e),Number(s))),t.interpreter.finish(r)}],[253,function(t){let[e,s]=t.stack.popN(2),r=new Uint8Array(0);s!==m&&(r=t.memory.read(Number(e),Number(s))),t.interpreter.revert(r)}],[255,async function(t){let e=t.stack.pop(),s=Xe(e);return t.interpreter.selfDestruct(s)}]]),W2=yr.get(96);for(let t=97;t<=127;t++)yr.set(t,W2);var Y2=yr.get(128);for(let t=129;t<=143;t++)yr.set(t,Y2);var Z2=yr.get(144);for(let t=145;t<=159;t++)yr.set(t,Z2);var J2=yr.get(160);for(let t=161;t<=164;t++)yr.set(t,J2);function mp(t){return"opcode"in t&&"opcodeName"in t&&"baseFee"in t&&"logicFunction"in t}var xi=class{async getBlock(){return{hash(){return new Uint8Array(32)}}}async putBlock(){}shallowCopy(){return this}},wa=new Uint8Array([239,1,0]);function pp(t,e,s,r,n){return Y(e,r)?n.param("netSstoreNoopGas"):Y(s,e)?s.length===0?n.param("netSstoreInitGas"):(r.length===0&&t.interpreter.refundGas(n.param("netSstoreClearRefundGas"),"EIP-1283 -> netSstoreClearRefund"),n.param("netSstoreCleanGas")):(s.length!==0&&(e.length===0?t.interpreter.subRefund(n.param("netSstoreClearRefundGas"),"EIP-1283 -> netSstoreClearRefund"):r.length===0&&t.interpreter.refundGas(n.param("netSstoreClearRefundGas"),"EIP-1283 -> netSstoreClearRefund")),Y(s,r)&&(s.length===0?t.interpreter.refundGas(n.param("netSstoreResetClearRefundGas"),"EIP-1283 -> netSstoreResetClearRefund"):t.interpreter.refundGas(n.param("netSstoreResetRefundGas"),"EIP-1283 -> netSstoreResetRefund")),n.param("netSstoreDirtyGas"))}function gp(t,e,s){let r=t.interpreter.getAddress().bytes,n=!t.interpreter.journal.isWarmedStorage(r,e),i=n?s.param("coldsloadGas"):s.param("warmstoragereadGas"),o=s.param("sstoreSentryEIP2200Gas")+1n,a=i>o?i:o;return t.interpreter.getGasLeft()<a&&re(E.errorMessages.OUT_OF_GAS),n&&t.interpreter.journal.addWarmedStorage(r,e),i}function bp(t,e,s,r,n,i){let o=Y(e,r),a=Y(s,e),c=Y(s,r),f=0n;return a&&!o&&(f+=i.param("storageWriteGas")),o||(s.length>0&&e.length>0&&r.length===0&&t.interpreter.refundGas(i.param("refundStorageClearGas"),"EIP-8038 -> refundStorageClear"),s.length>0&&e.length===0&&t.interpreter.subRefund(i.param("refundStorageClearGas"),"EIP-8038 -> refundStorageClear (reversed)"),c&&t.interpreter.refundGas(i.param("storageWriteGas"),"EIP-8038 -> storageWrite restore refund")),f}function yp(t,e,s,r,n,i){if(t.interpreter.getGasLeft()<=i.param("sstoreSentryEIP2200Gas")&&re(E.errorMessages.OUT_OF_GAS),Y(e,r)){let o=i.param("sstoreNoopEIP2200Gas");return $c(t,n,o,"noop",i)}if(Y(s,e))return s.length===0?i.param("sstoreInitEIP2200Gas"):(r.length===0&&t.interpreter.refundGas(i.param("sstoreClearRefundEIP2200Gas"),"EIP-2200 -> sstoreClearRefundEIP2200"),i.param("sstoreCleanEIP2200Gas"));if(s.length>0&&(e.length===0?t.interpreter.subRefund(i.param("sstoreClearRefundEIP2200Gas"),"EIP-2200 -> sstoreClearRefundEIP2200"):r.length===0&&t.interpreter.refundGas(i.param("sstoreClearRefundEIP2200Gas"),"EIP-2200 -> sstoreClearRefundEIP2200")),Y(s,r))if(s.length===0){let o=i.param("sstoreInitRefundEIP2200Gas");t.interpreter.refundGas($c(t,n,o,"initRefund",i),"EIP-2200 -> initRefund")}else{let o=i.param("sstoreCleanRefundEIP2200Gas");t.interpreter.refundGas(BigInt($c(t,n,o,"cleanRefund",i)),"EIP-2200 -> cleanRefund")}return i.param("sstoreDirtyEIP2200Gas")}var Mu=BigInt(2)**BigInt(160)-BigInt(1);async function Kc(t,e,s){let r=t.interpreter.getAddress();if(s!==void 0)return si(r.bytes,s,e);let i=(await t.stateManager.getAccount(r))?.nonce??m;return nn(r.bytes,ce(i))}async function jc(t,e,s,r){let n=await t.stateManager.getCode(s);if(Y(n.slice(0,3),wa)){let i=n.slice(3,24);return{gas:wo(t,i,e,r),delegationAddress:i}}return{gas:m,delegationAddress:null}}function Wc(t,e){mi(t,e)}var Yc=new Map([[10,async function(t,e,s){let[r,n]=t.stack.peek(2);if(n===m)return e;let i=n.toString(2).length/8;i>Math.trunc(i)&&(i=Math.trunc(i)+1),(i<1||i>32)&&re(E.errorMessages.OUT_OF_RANGE);let o=s.param("expByteGas");return e+=BigInt(i)*o,e}],[32,async function(t,e,s){let[r,n]=t.stack.peek(2);return e+=it(t,r,n,s),e+=s.param("keccak256WordGas")*Ks(n,nt),e}],[49,async function(t,e,s){let r=Xe(t.stack.peek()[0]),n=!0;if(s.isActivatedEIP(6800)||s.isActivatedEIP(7864)){let i=t.env.accessWitness.readAccountBasicData(r);e+=i,n=i===m}return s.isActivatedEIP(2929)&&(e+=Us(t,r.bytes,s,n)),e}],[55,async function(t,e,s){let[r,n,i]=t.stack.peek(3);return e+=it(t,r,i,s),i!==m&&(e+=s.param("copyGas")*Ks(i,nt)),e}],[57,async function(t,e,s){let[r,n,i]=t.stack.peek(3);if(e+=it(t,r,i,s),i!==m&&(e+=s.param("copyGas")*Ks(i,nt),(s.isActivatedEIP(6800)||s.isActivatedEIP(7864))&&t.env.chargeCodeAccesses===!0)){let o=t.interpreter.getAddress(),a=n+i,c=t.interpreter.getCodeSize();a>c&&(a=c),e+=t.env.accessWitness.readAccountCodeChunks(o,Number(n),Number(a))}return e}],[59,async function(t,e,s){let r=Xe(t.stack.peek()[0]),n=!0;if((s.isActivatedEIP(6800)||s.isActivatedEIP(7864))&&t.interpreter._evm.getPrecompile(r)===void 0&&!r.equals(Xe(s.param("systemAddress")))){let i=m;i+=t.env.accessWitness.readAccountBasicData(r),e+=i,n=i===m}return s.isActivatedEIP(2929)&&(e+=Us(t,r.bytes,s,n)),s.isActivatedEIP(8038)&&(e+=s.param("warmstoragereadGas")),e}],[60,async function(t,e,s){let[r,n,i,o]=t.stack.peek(4),a=Xe(r);e+=it(t,n,o,s);let c=!0;if((s.isActivatedEIP(6800)||s.isActivatedEIP(7864))&&t.interpreter._evm.getPrecompile(a)===void 0&&!a.equals(Xe(s.param("systemAddress")))){let f=m;f+=t.env.accessWitness.readAccountBasicData(a),e+=f,c=f===m}if(s.isActivatedEIP(2929)&&(e+=Us(t,a.bytes,s,c)),s.isActivatedEIP(8038)&&(e+=s.param("warmstoragereadGas")),o!==m&&(e+=s.param("copyGas")*Ks(o,nt),s.isActivatedEIP(6800)||s.isActivatedEIP(7864))){let f=i+o,u=BigInt((await t.stateManager.getCode(a)).length);f>u&&(f=u),e+=t.env.accessWitness.readAccountCodeChunks(a,Number(i),Number(f))}return e}],[62,async function(t,e,s){let[r,n,i]=t.stack.peek(3);return n+i>t.interpreter.getReturnDataSize()&&t.env.eof===void 0&&re(E.errorMessages.OUT_OF_GAS),e+=it(t,r,i,s),i!==m&&(e+=s.param("copyGas")*Ks(i,nt)),e}],[63,async function(t,e,s){let r=Xe(t.stack.peek()[0]),n=!0;if((s.isActivatedEIP(6800)||s.isActivatedEIP(7864))&&t.interpreter._evm.getPrecompile(r)===void 0&&!r.equals(Xe(s.param("systemAddress")))){let i=m;i+=t.env.accessWitness.readAccountCodeHash(r),e+=i,n=i===m}return s.isActivatedEIP(2929)&&(e+=Us(t,r.bytes,s,n)),e}],[81,async function(t,e,s){let r=t.stack.peek()[0];return e+=it(t,r,nt,s),e}],[82,async function(t,e,s){let r=t.stack.peek()[0];return e+=it(t,r,nt,s),e}],[83,async function(t,e,s){let r=t.stack.peek()[0];return e+=it(t,r,le,s),e}],[84,async function(t,e,s){let r=t.stack.peek()[0],n=Q(ce(r),32),i=!0;if(s.isActivatedEIP(6800)||s.isActivatedEIP(7864)){let o=t.interpreter.getAddress(),a=t.env.accessWitness.readAccountStorage(o,r);e+=a,i=a===m}return s.isActivatedEIP(2929)&&(e+=vu(t,n,!1,s,i)),e}],[85,async function(t,e,s){t.interpreter.isStatic()&&re(E.errorMessages.STATIC_STATE_CHANGE);let[r,n]=t.stack.peek(2),i=Q(ce(r),32),o;n===m?o=Uint8Array.from([]):o=ce(n);let a=async()=>({currentStorage:pi(await t.interpreter.storageLoad(i,!1,!1)),originalStorage:pi(await t.interpreter.storageLoad(i,!0,!1))}),c=!0;if(s.isActivatedEIP(8038)){e+=gp(t,i,s);let{currentStorage:u,originalStorage:l}=await a();e+=bp(t,u,l,pi(o),i,s),c=!1}else{let{currentStorage:u,originalStorage:l}=await a();s.hardfork()===v.Constantinople?e+=pp(t,u,l,pi(o),s):s.gteHardfork(v.Istanbul)?!s.isActivatedEIP(6800)&&!s.isActivatedEIP(7864)&&(e+=yp(t,u,l,pi(o),i,s)):e+=cp(t,u,pi(o),s)}s.isActivatedEIP(7928)&&t.interpreter._evm.blockLevelAccessList?.addStorageRead(t.interpreter.getAddress().toString(),i);let f=c;if(s.isActivatedEIP(6800)||s.isActivatedEIP(7864)){let u=t.interpreter.getAddress(),l=t.env.accessWitness.writeAccountStorage(u,r);e+=l,f=l===m}return s.isActivatedEIP(2929)&&(e+=vu(t,i,!0,s,f)),e}],[94,async function(t,e,s){let[r,n,i]=t.stack.peek(3),o=(i+vr)/nt;return e+=$0*o,e+=it(t,n,i,s),e+=it(t,r,i,s),e}],[160,async function(t,e,s){t.interpreter.isStatic()&&re(E.errorMessages.STATIC_STATE_CHANGE);let[r,n]=t.stack.peek(2),i=t.opCode-160;return(i<0||i>4)&&re(E.errorMessages.OUT_OF_RANGE),e+=it(t,r,n,s),e+=s.param("logTopicGas")*BigInt(i)+n*s.param("logDataGas"),e}],[211,async function(t,e,s){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let[r,n,i]=t.stack.peek(3);return e+=it(t,r,i,s),i!==m&&(e+=s.param("copyGas")*Ks(i,nt)),e}],[236,async function(t,e,s){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let r=t.env.code[t.programCounter+1],[n,i,o,a]=t.stack.peek(4);e+=it(t,o,a,s);let c=t.env.eof.container.body.containerSections[r];e+=s.param("keccak256WordGas")*Ks(BigInt(c.length),nt);let f=t.interpreter.getGasLeft()-e;return t.messageGasLimit=bi(f,f,t,s),e}],[238,async function(t,e,s){let[r,n]=t.stack.peek(2);return e+=it(t,r,n,s),e}],[240,async function(t,e,s){let[r,n,i]=t.stack.peek(3);if(s.isActivatedEIP(7928))return Gu(t,e,s,{offset:n,length:i,preChargeLabel:"CREATE pre-charges"},Kc);if(t.interpreter.isStatic()&&re(E.errorMessages.STATIC_STATE_CHANGE),s.isActivatedEIP(2929)&&(e+=Us(t,t.interpreter.getAddress().bytes,s,!1)),s.isActivatedEIP(3860)&&(e+=(i+vr)/nt*s.param("initCodeWordGas")),e+=it(t,n,i,s),s.isActivatedEIP(8037)){let a=await Kc(t,new Uint8Array),c=await qc(t,s,a);e>m&&(t.interpreter.useGas(e,"CREATE pre-charges"),e=m),c>m&&t.interpreter.chargeStateGas(c,"CREATE pre-charge new_account"),t.lastCreateNewAccountStateGas=c}let o=BigInt(t.interpreter.getGasLeft())-e;return o=bi(o,o,t,s),t.messageGasLimit=o,e}],[241,async function(t,e,s){let[r,n,i,o,a,c,f]=t.stack.peek(7);return t.interpreter.isStatic()&&i!==m&&re(E.errorMessages.STATIC_STATE_CHANGE),xa(t,e,s,{currentGasLimit:r,toAddress:Xe(n),value:i,inOffset:o,inLength:a,outOffset:c,outLength:f,includeValueTransfer:!0,includeNewAccountPostCheck:!0,eip7702GetAccessCost:jc,eip7702WarmAddress:Wc})}],[242,async function(t,e,s){let[r,n,i,o,a,c,f]=t.stack.peek(7);return xa(t,e,s,{currentGasLimit:r,toAddress:Xe(n),value:i,inOffset:o,inLength:a,outOffset:c,outLength:f,includeValueTransfer:!0,includeNewAccountPostCheck:!1,eip7702GetAccessCost:jc,eip7702WarmAddress:Wc})}],[243,async function(t,e,s){let[r,n]=t.stack.peek(2);return e+=it(t,r,n,s),e}],[244,async function(t,e,s){let[r,n,i,o,a,c]=t.stack.peek(6);return xa(t,e,s,{currentGasLimit:r,toAddress:Xe(n),value:m,inOffset:i,inLength:o,outOffset:a,outLength:c,includeValueTransfer:!1,includeNewAccountPostCheck:!1,eip7702GetAccessCost:jc,eip7702WarmAddress:Wc})}],[245,async function(t,e,s){let[r,n,i,o]=t.stack.peek(4),a=Q(ce(o),32);if(s.isActivatedEIP(7928))return Gu(t,e,s,{offset:n,length:i,salt:a,extraPreTargetGas:s.param("keccak256WordGas")*Ks(i,nt),preChargeLabel:"CREATE2 pre-charges"},Kc);if(t.interpreter.isStatic()&&re(E.errorMessages.STATIC_STATE_CHANGE),e+=it(t,n,i,s),s.isActivatedEIP(2929)&&(e+=Us(t,t.interpreter.getAddress().bytes,s,!1)),s.isActivatedEIP(3860)&&(e+=(i+vr)/nt*s.param("initCodeWordGas")),e+=s.param("keccak256WordGas")*Ks(i,nt),s.isActivatedEIP(8037)){let f=new Uint8Array(0);i!==m&&(f=t.memory.read(Number(n),Number(i),!0));let u=await Kc(t,f,a),l=await qc(t,s,u);e>m&&(t.interpreter.useGas(e,"CREATE2 pre-charges"),e=m),l>m&&t.interpreter.chargeStateGas(l,"CREATE2 pre-charge new_account"),t.lastCreateNewAccountStateGas=l}let c=t.interpreter.getGasLeft()-e;return c=bi(c,c,t,s),t.messageGasLimit=c,e}],[248,async function(t,e,s){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let[r,n,i,o]=t.stack.peek(4);t.interpreter.isStatic()&&o!==m&&re(E.errorMessages.STATIC_STATE_CHANGE),o>m&&(e+=s.param("callValueTransferGas")),r>Mu&&re(M.INVALID_EXTCALL_TARGET),e+=it(t,n,i,s);let a=Xe(r);if(e+=Us(t,a.bytes,s),o>m){let h=await t.stateManager.getAccount(a);(h===void 0||h.isEmpty())&&(e+=s.param("callNewAccountGas"))}let c=s.param("minRetainedGas"),f=s.param("minCalleeGas"),u=t.interpreter.getGasLeft()-e,l=u/sn,d;return l<c?d=u-c:d=u-l,(t.env.depth>=Number(s.param("stackLimit"))||t.env.contract.balance<o||d<f)&&(d=-le),t.messageGasLimit=d,e}],[249,async function(t,e,s){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let[r,n,i]=t.stack.peek(3);r>Mu&&re(M.INVALID_EXTCALL_TARGET),e+=it(t,n,i,s);let o=Xe(r);e+=Us(t,o.bytes,s);let a=s.param("minRetainedGas"),c=s.param("minCalleeGas"),f=t.interpreter.getGasLeft()-e,u=f/sn,l;return u<a?l=f-a:l=f-u,(t.env.depth>=Number(s.param("stackLimit"))||l<c)&&(l=-le),t.messageGasLimit=l,e}],[250,async function(t,e,s){let[r,n,i,o,a,c]=t.stack.peek(6);return xa(t,e,s,{currentGasLimit:r,toAddress:Xe(n),value:m,inOffset:i,inLength:o,outOffset:a,outLength:c,includeValueTransfer:!1,includeNewAccountPostCheck:!1,eip7702GetAccessCost:jc,eip7702WarmAddress:Wc})}],[251,async function(t,e,s){t.env.eof===void 0&&re(E.errorMessages.INVALID_OPCODE);let[r,n,i]=t.stack.peek(3);r>Mu&&re(M.INVALID_EXTCALL_TARGET),e+=it(t,n,i,s);let o=Xe(r);e+=Us(t,o.bytes,s);let a=s.param("minRetainedGas"),c=s.param("minCalleeGas"),f=t.interpreter.getGasLeft()-e,u=f/sn,l;return u<a?l=f-a:l=f-u,(t.env.depth>=Number(s.param("stackLimit"))||l<c)&&(l=-le),t.messageGasLimit=l,e}],[253,async function(t,e,s){let[r,n]=t.stack.peek(2);return e+=it(t,r,n,s),e}],[255,async function(t,e,s){t.interpreter.isStatic()&&re(E.errorMessages.STATIC_STATE_CHANGE);let r=t.stack.peek()[0],n=Xe(r),i=t.interpreter.getAddress(),o=await t.interpreter.getExternalBalance(i),a=m;if(s.gteHardfork(v.SpuriousDragon)){if(o>m){let u=await t.stateManager.getAccount(n);(u===void 0||u.isEmpty())&&(s.isActivatedEIP(8038)?a=s.param("accountWriteGas"):a=s.param("callNewAccountGas"))}}else s.gteHardfork(v.TangerineWhistle)&&(await t.stateManager.getAccount(n)!==void 0||(a=s.param("callNewAccountGas")));let c=!0;if((s.isActivatedEIP(6800)||s.isActivatedEIP(7864))&&t.env.chargeCodeAccesses===!0){e+=t.env.accessWitness.readAccountBasicData(i),o>m&&(e+=t.env.accessWitness.writeAccountBasicData(i));let u=t.env.accessWitness.readAccountBasicData(n);o>m&&(u+=t.env.accessWitness.writeAccountBasicData(n)),e+=u,c=u===m}let f=m;return s.isActivatedEIP(2929)&&(f=wo(t,n.bytes,s,c,!0),e+=f),s.isActivatedEIP(7928)&&e<=t.interpreter.getGasLeft()&&Mr(t,n.bytes,s),s.isActivatedEIP(2929)&&mi(t,n.bytes),e+=a,e}]]),X2=Yc.get(160);for(let t=161;t<=164;t++)Yc.set(t,X2);var $u=class{constructor({code:e,name:s,fullName:r,fee:n,isAsync:i,dynamicGas:o}){this.code=e,this.name=s,this.fullName=r,this.fee=n,this.feeBigInt=BigInt(n),this.isAsync=i,this.dynamicGas=o,this.isInvalid=this.name==="INVALID",Object.freeze(this)}},$=t=>({name:t,isAsync:!1,dynamicGas:!1}),ts=t=>({name:t,isAsync:!1,dynamicGas:!0}),ss=t=>({name:t,isAsync:!0,dynamicGas:!1}),et=t=>({name:t,isAsync:!0,dynamicGas:!0}),Q2={0:$("STOP"),1:$("ADD"),2:$("MUL"),3:$("SUB"),4:$("DIV"),5:$("SDIV"),6:$("MOD"),7:$("SMOD"),8:$("ADDMOD"),9:$("MULMOD"),10:ts("EXP"),11:$("SIGNEXTEND"),16:$("LT"),17:$("GT"),18:$("SLT"),19:$("SGT"),20:$("EQ"),21:$("ISZERO"),22:$("AND"),23:$("OR"),24:$("XOR"),25:$("NOT"),26:$("BYTE"),32:ts("KECCAK256"),48:ss("ADDRESS"),49:et("BALANCE"),50:ss("ORIGIN"),51:ss("CALLER"),52:ss("CALLVALUE"),53:ss("CALLDATALOAD"),54:ss("CALLDATASIZE"),55:et("CALLDATACOPY"),56:$("CODESIZE"),57:ts("CODECOPY"),58:$("GASPRICE"),59:et("EXTCODESIZE"),60:et("EXTCODECOPY"),64:ss("BLOCKHASH"),65:ss("COINBASE"),66:ss("TIMESTAMP"),67:ss("NUMBER"),68:ss("DIFFICULTY"),69:ss("GASLIMIT"),80:$("POP"),81:ts("MLOAD"),82:ts("MSTORE"),83:ts("MSTORE8"),84:et("SLOAD"),85:et("SSTORE"),86:$("JUMP"),87:$("JUMPI"),88:$("PC"),89:$("MSIZE"),90:$("GAS"),91:$("JUMPDEST"),96:$("PUSH"),97:$("PUSH"),98:$("PUSH"),99:$("PUSH"),100:$("PUSH"),101:$("PUSH"),102:$("PUSH"),103:$("PUSH"),104:$("PUSH"),105:$("PUSH"),106:$("PUSH"),107:$("PUSH"),108:$("PUSH"),109:$("PUSH"),110:$("PUSH"),111:$("PUSH"),112:$("PUSH"),113:$("PUSH"),114:$("PUSH"),115:$("PUSH"),116:$("PUSH"),117:$("PUSH"),118:$("PUSH"),119:$("PUSH"),120:$("PUSH"),121:$("PUSH"),122:$("PUSH"),123:$("PUSH"),124:$("PUSH"),125:$("PUSH"),126:$("PUSH"),127:$("PUSH"),128:$("DUP"),129:$("DUP"),130:$("DUP"),131:$("DUP"),132:$("DUP"),133:$("DUP"),134:$("DUP"),135:$("DUP"),136:$("DUP"),137:$("DUP"),138:$("DUP"),139:$("DUP"),140:$("DUP"),141:$("DUP"),142:$("DUP"),143:$("DUP"),144:$("SWAP"),145:$("SWAP"),146:$("SWAP"),147:$("SWAP"),148:$("SWAP"),149:$("SWAP"),150:$("SWAP"),151:$("SWAP"),152:$("SWAP"),153:$("SWAP"),154:$("SWAP"),155:$("SWAP"),156:$("SWAP"),157:$("SWAP"),158:$("SWAP"),159:$("SWAP"),160:ts("LOG"),161:ts("LOG"),162:ts("LOG"),163:ts("LOG"),164:ts("LOG"),240:et("CREATE"),241:et("CALL"),242:et("CALLCODE"),243:ts("RETURN"),254:$("INVALID"),255:et("SELFDESTRUCT")},Hu=[{hardfork:v.Homestead,opcodes:{244:et("DELEGATECALL")}},{hardfork:v.TangerineWhistle,opcodes:{84:et("SLOAD"),241:et("CALL"),242:et("CALLCODE"),59:et("EXTCODESIZE"),60:et("EXTCODECOPY"),244:et("DELEGATECALL"),255:et("SELFDESTRUCT"),49:et("BALANCE")}},{hardfork:v.Byzantium,opcodes:{253:ts("REVERT"),250:et("STATICCALL"),61:ss("RETURNDATASIZE"),62:et("RETURNDATACOPY")}},{hardfork:v.Constantinople,opcodes:{27:$("SHL"),28:$("SHR"),29:$("SAR"),63:et("EXTCODEHASH"),245:et("CREATE2")}},{hardfork:v.Istanbul,opcodes:{70:$("CHAINID"),71:$("SELFBALANCE")}},{hardfork:v.Paris,opcodes:{68:ss("PREVRANDAO")}}],ex=[{eip:8024,opcodes:{230:$("DUPN"),231:$("SWAPN"),232:$("EXCHANGE")}},{eip:1153,opcodes:{92:$("TLOAD"),93:$("TSTORE")}},{eip:3198,opcodes:{72:$("BASEFEE")}},{eip:3855,opcodes:{95:$("PUSH0")}},{eip:4200,opcodes:{224:$("RJUMP"),225:$("RJUMPI"),226:$("RJUMPV")}},{eip:4750,opcodes:{227:$("CALLF"),228:$("RETF")}},{eip:4844,opcodes:{73:$("BLOBHASH")}},{eip:5656,opcodes:{94:ts("MCOPY")}},{eip:6206,opcodes:{229:$("JUMPF")}},{eip:7069,opcodes:{247:$("RETURNDATALOAD"),248:et("EXTCALL"),249:et("EXTDELEGATECALL"),251:et("EXTSTATICCALL")}},{eip:7480,opcodes:{208:$("DATALOAD"),209:$("DATALOADN"),210:$("DATASIZE"),211:ts("DATACOPY")}},{eip:7516,opcodes:{74:$("BLOBBASEFEE")}},{eip:7843,opcodes:{75:ss("SLOTNUM")}},{eip:7620,opcodes:{236:et("EOFCREATE"),238:et("RETURNCONTRACT")}},{eip:7939,opcodes:{30:$("CLZ")}}];function tx(t){let e=new Map;for(let[s,r]of Object.entries(t)){let n=parseInt(s,10);isNaN(r.fee)&&(r.fee=0),e.set(n,new $u({code:n,fullName:ap(n,r.name),...r}))}return e}function Vu(t,e){let s={...Q2},r=new Map(yr),n=new Map(Yc);for(let c=0;c<Hu.length;c++)t.gteHardfork(Hu[c].hardfork)&&(s={...s,...Hu[c].opcodes});for(let c of ex)t.isActivatedEIP(c.eip)&&(s={...s,...c.opcodes});for(let c in s){let f=Number(t.param(`${s[c].name.toLowerCase()}Gas`));if(f===void 0)throw p(`base fee not defined for: ${s[c].name}`);s[c].fee=f}if(e)for(let c of e){let f=c;if(!mp(f)){delete s[f.opcode];continue}let u={[f.opcode]:{name:f.opcodeName,isAsync:!0,dynamicGas:f.gasFunction!==void 0,fee:f.baseFee,feeBigInt:BigInt(f.baseFee)}};s={...s,...u},f.gasFunction!==void 0&&n.set(f.opcode,f.gasFunction),r.set(f.opcode,f.logicFunction)}let i=tx(s),o=[];for(let[c,f]of i){let u=n.get(c),l=r.get(c);o[c]={opcodeInfo:f,opHandler:l,gasHandler:u}}let a=o[254];for(let c=0;c<=255;c++)o[c]===void 0&&(o[c]=a);return{dynamicGasHandlers:n,handlers:r,opcodes:i,opcodeMap:o}}var Zc=class{constructor(e){this._len=0,this._store=[],this._maxHeight=e??1024}get length(){return this._len}push(e){if(this._len>=this._maxHeight)throw new E(E.errorMessages.STACK_OVERFLOW);this._store[this._len++]=e}pop(){if(this._len<1)throw new E(E.errorMessages.STACK_UNDERFLOW);return this._store[--this._len]}popN(e=1){if(this._len<e)throw new E(E.errorMessages.STACK_UNDERFLOW);if(e===0)return[];let s=Array(e),r=this._store;for(let n=0;n<e;n++)s[n]=r[--this._len];return s}peek(e=1){let s=Array(e),r=this._len;for(let n=0;n<e;n++){let i=--r;if(i<0)throw new E(E.errorMessages.STACK_UNDERFLOW);s[n]=this._store[i]}return s}swap(e){if(this._len<=e)throw new E(E.errorMessages.STACK_UNDERFLOW);let s=this._len-1,r=s-e,n=this._store,i=n[s];n[s]=n[r],n[r]=i}dup(e){let s=this._len;if(s<e)throw new E(E.errorMessages.STACK_UNDERFLOW);if(s>=this._maxHeight)throw new E(E.errorMessages.STACK_OVERFLOW);let r=s-e;this._store[this._len++]=this._store[r]}exchange(e,s){let r=this._len-1,n=r-e,i=r-s;if(n<0||i<0)throw new E(E.errorMessages.STACK_UNDERFLOW);let o=this._store[i];this._store[i]=this._store[n],this._store[n]=o}getStack(){return this._store.slice(0,this._len)}};var In=(0,zu.default)("evm:gas");function sx(t){return typeof t=="object"&&t!==null&&"errorType"in t&&t.errorType===Mc}var Jc=class{constructor(e,s,r,n,i,o,a,c){if(this.opDebuggers={},this._evm=e,this._stateManager=s,this.common=this._evm.common,this.common.consensusType()==="poa"&&this._evm._optsCached.cliqueSigner===void 0)throw p("Must include cliqueSigner function if clique/poa is being used for consensus type");this._runState={programCounter:0,opCode:254,memory:new Hc,memoryWordCount:m,highestMemCost:m,stack:new Zc,code:new Uint8Array(0),validJumps:Uint8Array.from([]),cachedPushes:{},stateManager:this._stateManager,blockchain:r,env:n,shouldDoJumpAnalysis:!0,interpreter:this,gasRefund:n.gasRefund,gasLeft:i,stateGasSpilled:m,returnBytes:new Uint8Array(0)},this.journal=o,this._env=n,this._result={logs:n.initialLogs?[...n.initialLogs]:[],returnValue:void 0,selfdestruct:new Map},this.profilerOpts=c,this.performanceLogger=a}async run(e,s={}){if(!this.common.isActivatedEIP(3540)||e[0]!==239)this._runState.code=e;else if(this.common.isActivatedEIP(3540)){if(e[1]!==0)return{runState:this._runState,exceptionError:new E(E.errorMessages.INVALID_BYTECODE_RESULT)};if(e[2]!==1)return{runState:this._runState,exceptionError:new E(E.errorMessages.INVALID_EOF_FORMAT)};this._runState.code=e;let f=this._env.isCreate&&this._env.depth===0,u=f?Is.TxInitmode:Is.Default;try{np(this._runState,u)}catch{return{runState:this._runState,exceptionError:new E(E.errorMessages.INVALID_EOF_FORMAT)}}if(f)try{Fc(this._runState.code,this._evm,As.InitCode,Is.TxInitmode)}catch{return{runState:this._runState,exceptionError:new E(E.errorMessages.INVALID_EOF_FORMAT)}}}this._runState.programCounter=s.pc??this._runState.programCounter;let r=this._runState.programCounter;if(r!==0&&(r<0||r>=this._runState.code.length))throw p("Internal error: program counter not in range");let n,i,o=!0,a,c;for(this.profilerOpts?.enabled===!0&&this.performanceLogger.hasTimer()&&(a=this.performanceLogger.pauseTimer(),c=this.performanceLogger.startTimer("Overhead"));this._runState.programCounter<this._runState.code.length;){let f=this._runState.programCounter,u,l;if(o){if(u=this._runState.code[f],u===86||u===87||u===94){let{jumps:d,pushes:h,opcodesCached:b}=this._getValidJumpDestinations(this._runState.code);this._runState.validJumps=d,this._runState.cachedPushes=h,this._runState.shouldDoJumpAnalysis=!1,i=b,o=!1}}else l=i[f],u=l.opcodeInfo.code;if(u===254&&this.common.isActivatedEIP(7864)&&this._runState.env.chargeCodeAccesses===!0){let d=this._runState.interpreter.getAddress();if(!await this._runState.stateManager.checkChunkWitnessPresent(d,f))throw Error(`Invalid witness with missing codeChunk for pc=${f}`)}this._runState.opCode=u;try{c!==void 0&&this.performanceLogger.pauseTimer(),await this.runStep(l),c!==void 0&&this.performanceLogger.unpauseTimer(c)}catch(d){if(this._runState.env.accessWitness?.revert(),c!==void 0&&this.performanceLogger.unpauseTimer(c),!("errorType"in d&&d.errorType===Mc))throw d;d.error!==E.errorMessages.STOP&&(n=d);break}}return n===void 0&&this._runState.eip8037BurnLeftoverAfterCreateHaltOntoAlive===!0&&this._runState.gasLeft>m&&(this._runState.gasLeft=m,n=new E(E.errorMessages.OUT_OF_GAS)),a!==void 0&&(this.performanceLogger.stopTimer(c,0),this.performanceLogger.unpauseTimer(a)),{runState:this._runState,exceptionError:n}}async runStep(e){let s=e??this.lookupOpInfo(this._runState.opCode),r=s.opcodeInfo,n;this.profilerOpts?.enabled===!0&&(n=this.performanceLogger.startTimer(r.name));let i=r.feeBigInt,o=this._runState.memoryWordCount;try{if(r.dynamicGas)try{i=await s.gasHandler(this._runState,i,this.common)}catch(c){throw sx(c)&&(this._evm.events.listenerCount("step")>0||this._evm.DEBUG)&&await this._runStepHook(i,this.getGasLeft(),o),c}if((this._evm.events.listenerCount("step")>0||this._evm.DEBUG)&&await this._runStepHook(i,this.getGasLeft(),o),(this.common.isActivatedEIP(6800)||this.common.isActivatedEIP(7864))&&this._env.chargeCodeAccesses===!0){let c=this._runState.interpreter.getAddress(),f=this._runState.env.accessWitness.readAccountCodeChunks(c,this._runState.programCounter,this._runState.programCounter);i+=f,In(`codechunk accessed statelessGas=${f} (-> ${i})`)}if(r.isInvalid)throw new E(E.errorMessages.INVALID_OPCODE);this.useGas(i,r),this._runState.programCounter++,lp(this._runState);let a=s.opHandler;r.isAsync?await a.apply(null,[this._runState,this.common]):a.apply(null,[this._runState,this.common]),this._runState.env.accessWitness?.commit()}finally{this.profilerOpts?.enabled===!0&&this.performanceLogger.stopTimer(n,Number(i),"opcodes",r.fee,Number(i)-r.fee)}}lookupOpInfo(e){return this._evm._opcodeMap[e]}async _runStepHook(e,s,r){let n=this.lookupOpInfo(this._runState.opCode).opcodeInfo,i=this._env.eof?.container.header.getSectionFromProgramCounter(this._runState.programCounter),o,a;if(n.code===253){let[f,u]=this._runState.stack.peek(2);o=new Uint8Array(0),u!==m&&(o=this._runState.memory.read(Number(f),Number(u)))}Dr[n.code]!==void 0&&Dr[n.code].intermediates>0&&(a=this._runState.code.slice(this._runState.programCounter+1,this._runState.programCounter+1+Dr[n.code].intermediates));let c={pc:this._runState.programCounter,gasLeft:s,gasRefund:this._runState.gasRefund,opcode:{name:n.fullName,fee:n.fee,dynamicFee:e,isAsync:n.isAsync,code:n.code},stack:this._runState.stack.getStack(),depth:this._env.depth,address:this._env.address,account:this._env.contract,memory:this._runState.memory._store.slice(0,Number(r)*32),memoryWordCount:r,codeAddress:this._env.codeAddress,stateManager:this._runState.stateManager,eofSection:i,immediate:a,error:o,eofFunctionDepth:this._env.eof!==void 0?this._env.eof?.eofRunState.returnStack.length+1:void 0};if(this._evm.DEBUG){let f=[];f=c.stack.map(d=>we(BigInt(d)));let u=c.opcode.name,l={pc:c.pc,op:u,gas:we(c.gasLeft),gasCost:we(e),stack:f,depth:c.depth};u in this.opDebuggers||(this.opDebuggers[u]=(0,zu.default)(`evm:ops:${u}`)),this.opDebuggers[u](JSON.stringify(l))}await this._evm._emit("step",c)}_getValidJumpDestinations(e){let s=new Uint8Array(e.length),r={},n=Array(e.length);for(let i=0;i<e.length;i++){let o=e[i];if(n[i]=this.lookupOpInfo(o),o<=127)if(o>=96){let a=o-95,c=e.subarray(i+1,i+o-94);c.length<a&&(c=ut(c,a));let f=G(c);r[i+1]=f,i+=a}else o===91&&(s[i]=1);else if(this.common.isActivatedEIP(8024)&&(o===230||o===231||o===232)){let a=e[i+1];if(a===void 0)continue;(o===232?Fu(a):Uu(a))===!0&&i++}}return{jumps:s,pushes:r,opcodesCached:n}}useGas(e,s){if(this._runState.gasLeft-=e,this._evm.DEBUG){let r="";typeof s=="string"?r=s+": ":s!==void 0&&(r=`${s.name} fee: `),In(`${r}used ${e} gas (-> ${this._runState.gasLeft})`)}this._runState.gasLeft<m&&(this._runState.gasLeft=m,re(E.errorMessages.OUT_OF_GAS))}refundGas(e,s){this._evm.DEBUG&&In(`${typeof s=="string"?s+": ":""}refund ${e} gas (-> ${this._runState.gasRefund})`),this._runState.gasRefund+=e}chargeStateGas(e,s){if(e===m)return;let r=this._evm,n=e;if(r.stateGasReservoir>m){let i=n<r.stateGasReservoir?n:r.stateGasReservoir;r.stateGasReservoir-=i,n-=i}n>m&&(this.useGas(n,s!==void 0?`state-gas spill: ${s}`:"state-gas spill"),this._runState.stateGasSpilled+=n),r.executionStateGasUsed+=e,r.DEBUG&&In(`${s!==void 0?s+": ":""}charged ${e} state gas (reservoir=${r.stateGasReservoir}, executionStateGasUsed=${r.executionStateGasUsed}, gasLeft=${this._runState.gasLeft}, spilled=${this._runState.stateGasSpilled})`)}creditStateGasRefund(e,s){if(e===m)return;let r=this._evm,n=this._runState,i=e<n.stateGasSpilled?e:n.stateGasSpilled;n.gasLeft+=i,n.stateGasSpilled-=i,r.stateGasReservoir+=e-i,r.executionStateGasUsed-=e,r.DEBUG&&In(`${s!==void 0?s+": ":""}credited ${e} state gas refund (gasLeft +${i}, reservoir=${r.stateGasReservoir}, executionStateGasUsed=${r.executionStateGasUsed})`)}refillStateGasReservoir(e,s){if(e===m)return;let r=this._evm;r.stateGasReservoir+=e,r.executionStateGasUsed-=e,r.DEBUG&&In(`${s!==void 0?s+": ":""}refilled ${e} state gas (reservoir=${r.stateGasReservoir}, executionStateGasUsed=${r.executionStateGasUsed})`)}subRefund(e,s){this._evm.DEBUG&&In(`${typeof s=="string"?s+": ":""}sub gas refund ${e} (-> ${this._runState.gasRefund})`),this._runState.gasRefund-=e,this._runState.gasRefund<m&&(this._runState.gasRefund=m,re(E.errorMessages.REFUND_EXHAUSTED))}addStipend(e){this._evm.DEBUG&&In(`add stipend ${e} (-> ${this._runState.gasLeft})`),this._runState.gasLeft+=e}async getExternalBalance(e){if(this._evm.common.isActivatedEIP(7928)&&this._evm.blockLevelAccessList?.addAddress(e.toString()),e.equals(this._env.address))return this._env.contract.balance;let s=await this._stateManager.getAccount(e);return s||(s=new Ne),s.balance}async storageStore(e,s){let r;this._evm.common.isActivatedEIP(7928)&&(r=await this._stateManager.originalStorageCache.get(this._env.address,e)),await this._stateManager.putStorage(this._env.address,e,s),this._evm.common.isActivatedEIP(7928)&&this._evm.blockLevelAccessList?.addStorageWrite(this._env.address.toString(),e,s,this._evm.blockLevelAccessList.blockAccessIndex,r);let n=await this._stateManager.getAccount(this._env.address);if(!n)throw p("could not read account while persisting memory");this._env.contract=n}async storageLoad(e,s=!1,r=!0){return this._evm.common.isActivatedEIP(7928)&&r&&this._evm.blockLevelAccessList?.addStorageRead(this._env.address.toString(),e),s?this._stateManager.originalStorageCache.get(this._env.address,e):this._stateManager.getStorage(this._env.address,e)}transientStorageStore(e,s){return this._evm.transientStorage.put(this._env.address,e,s)}transientStorageLoad(e){return this._evm.transientStorage.get(this._env.address,e)}finish(e){this._result.returnValue=e,re(E.errorMessages.STOP)}revert(e){this._result.returnValue=e,re(E.errorMessages.REVERT)}getAddress(){return this._env.address}getSelfBalance(){return this._env.contract.balance}getCallValue(){return this._env.callValue}getCallData(){return this._env.callData}getCallDataSize(){return BigInt(this._env.callData.length)}getCaller(){return G(this._env.caller.bytes)}getCodeSize(){return BigInt(this._env.code.length)}getCode(){return this._env.code}getGasLeft(){return this._runState.gasLeft}getReturnDataSize(){return BigInt(this._runState.returnBytes.length)}getReturnData(){return this._runState.returnBytes}isStatic(){return this._env.isStatic}getTxGasPrice(){return this._env.gasPrice}getTxOrigin(){return G(this._env.origin.bytes)}getBlockNumber(){return this._env.block.header.number}getBlockCoinbase(){let e;return this.common.consensusAlgorithm()===Or.Clique?e=this._evm._optsCached.cliqueSigner(this._env.block.header):e=this._env.block.header.coinbase,G(e.toBytes())}getBlockTimestamp(){return this._env.block.header.timestamp}getBlockDifficulty(){return this._env.block.header.difficulty}getBlockPrevRandao(){return G(this._env.block.header.prevRandao)}getBlockGasLimit(){return this._env.block.header.gasLimit}getBlockSlotNumber(){if(this._env.block.header.slotNumber===void 0)throw p("slotNumber is not available on this block");return this._env.block.header.slotNumber}getBlockBaseFee(){let e=this._env.block.header.baseFeePerGas;if(e===void 0)throw p("Block has no Base Fee");return e}getBlobBaseFee(){let e=this._env.block.header.getBlobGasPrice();if(e===void 0)throw p("Block has no Blob Base Fee");return e}getChainId(){return this.common.chainId()}async call(e,s,r,n){let i=new Gs({caller:this._env.address,gasLimit:e,to:s,value:r,data:n,isStatic:this._env.isStatic,depth:this._env.depth+1,blobVersionedHashes:this._env.blobVersionedHashes,accessWitness:this._env.accessWitness});return this._baseCall(i)}async callCode(e,s,r,n){let i=new Gs({caller:this._env.address,gasLimit:e,to:this._env.address,codeAddress:s,value:r,data:n,isStatic:this._env.isStatic,depth:this._env.depth+1,blobVersionedHashes:this._env.blobVersionedHashes,accessWitness:this._env.accessWitness});return this._baseCall(i)}async callStatic(e,s,r,n){let i=new Gs({caller:this._env.address,gasLimit:e,to:s,value:r,data:n,isStatic:!0,depth:this._env.depth+1,blobVersionedHashes:this._env.blobVersionedHashes,accessWitness:this._env.accessWitness});return this._baseCall(i)}async callDelegate(e,s,r,n){let i=new Gs({caller:this._env.caller,gasLimit:e,to:this._env.address,codeAddress:s,value:r,data:n,isStatic:this._env.isStatic,delegatecall:!0,depth:this._env.depth+1,blobVersionedHashes:this._env.blobVersionedHashes,accessWitness:this._env.accessWitness});return this._baseCall(i)}async _baseCall(e){let s=new Map(this._result.selfdestruct);e.selfdestruct=s,e.gasRefund=this._runState.gasRefund,this._runState.returnBytes=new Uint8Array(0);let r;if(this.common.isActivatedEIP(6780)&&(r=new Set(this._result.createdAddresses),e.createdAddresses=r),this._runState.returnBytes=new Uint8Array(0),this._env.depth>=Number(this.common.param("stackLimit"))||e.delegatecall!==!0&&this._env.contract.balance<e.value){let i=this._runState.lastCallNewAccountStateGas??m;return i>m&&(this.creditStateGasRefund(i,"CALL fail-fast new_account"),this._runState.lastCallNewAccountStateGas=m),m}let n=await this._evm.runCall({message:e});if(n.execResult.logs&&(this._result.logs=this._result.logs.concat(n.execResult.logs)),this.useGas(n.execResult.executionGasUsed,"CALL, STATICCALL, DELEGATECALL, CALLCODE"),this.common.isActivatedEIP(8037)){this._runState.stateGasSpilled+=n.execResult.stateGasSpilled??m;let i=this._runState.lastCallNewAccountStateGas??m;n.execResult.exceptionError!==void 0&&i>m&&this.creditStateGasRefund(i,"CALL child-failure new_account"),this._runState.lastCallNewAccountStateGas=m}if(n.execResult.returnValue!==void 0&&(!n.execResult.exceptionError||n.execResult.exceptionError.error===E.errorMessages.REVERT)&&(this._runState.returnBytes=n.execResult.returnValue),!n.execResult.exceptionError){for(let[o,a]of s)this._result.selfdestruct.set(o,a);if(this.common.isActivatedEIP(6780))for(let o of r)this._result.createdAddresses.add(o);let i=await this._stateManager.getAccount(this._env.address);if(!i)throw p("could not read contract account");this._env.contract=i,this._runState.gasRefund=n.execResult.gasRefund??m}return this._getReturnCode(n)}async create(e,s,r,n,i){let o=new Map(this._result.selfdestruct),a=this._env.address,c=this._env.depth+1;this._runState.returnBytes=new Uint8Array(0);let f=b=>{let g=this._runState.lastCreateNewAccountStateGas??m;g!==m&&(this.creditStateGasRefund(g,b),this._runState.lastCreateNewAccountStateGas=m)};if(this._env.depth>=Number(this.common.param("stackLimit"))||this._env.contract.balance<s)return f("CREATE fail-fast new_account"),m;if(this._env.contract.nonce>=Pr)return f("CREATE fail-fast new_account"),m;let u=n?si(this._env.address.bytes,n,r):nn(this._env.address.bytes,ce(this._env.contract.nonce));if(this.common.isActivatedEIP(8038)&&this.common.isActivatedEIP(2929)&&this.journal.addWarmedAddress(u),this._env.contract.nonce+=le,await this.journal.putAccount(this._env.address,this._env.contract),this.common.isActivatedEIP(7928)&&this._evm.blockLevelAccessList.addNonceChange(this._env.address.toString(),this._env.contract.nonce,this._evm.blockLevelAccessList.blockAccessIndex),this.common.isActivatedEIP(7928)){let b=await this._stateManager.getAccount(new ve(u));if(b!==void 0&&(b.nonce>m||Y(b.codeHash,Ht)===!1||Y(b.storageRoot,Rt)===!1))return this.useGas(e,"CREATE collision"),this._evm.blockLevelAccessList.addAddress(I(u)),f("CREATE collision new_account"),m}if(this.common.isActivatedEIP(3860)&&r.length>Number(this.common.param("maxInitCodeSize"))&&this._evm.allowUnlimitedInitCodeSize===!1)return f("CREATE fail-fast new_account"),m;let l=new Gs({caller:a,gasLimit:e,value:s,data:r,eofCallData:i,salt:n,depth:c,selfdestruct:o,gasRefund:this._runState.gasRefund,blobVersionedHashes:this._env.blobVersionedHashes,accessWitness:this._env.accessWitness}),d;this.common.isActivatedEIP(6780)&&(d=new Set(this._result.createdAddresses),l.createdAddresses=d);let h=await this._evm.runCall({message:l});if(h.execResult.logs&&(this._result.logs=this._result.logs.concat(h.execResult.logs)),this.useGas(h.execResult.executionGasUsed,"CREATE"),this.common.isActivatedEIP(8037))if(h.execResult.exceptionError!==void 0)if(h.execResult.exceptionError.error!==E.errorMessages.REVERT&&l.createdTargetAlive===!0){let g=this._runState.lastCreateNewAccountStateGas??m;if(g>m){let y=g<this._runState.stateGasSpilled?g:this._runState.stateGasSpilled;this._runState.stateGasSpilled-=y,this._evm.executionStateGasUsed-=y;let w=g-y;w>m&&this.refillStateGasReservoir(w,"CREATE halt onto alive reservoir"),this._runState.lastCreateNewAccountStateGas=m,this._runState.eip8037BurnLeftoverAfterCreateHaltOntoAlive=!0}}else f("CREATE failure new_account");else this._runState.stateGasSpilled+=h.execResult.stateGasSpilled??m,l.createdTargetAlive===!0&&f("CREATE onto alive account new_account");if(h.execResult.exceptionError&&h.execResult.exceptionError.error===E.errorMessages.REVERT&&(this._runState.returnBytes=h.execResult.returnValue),!h.execResult.exceptionError||h.execResult.exceptionError.error===E.errorMessages.CODESTORE_OUT_OF_GAS){for(let[g,y]of o)this._result.selfdestruct.set(g,y);if(this.common.isActivatedEIP(6780))for(let g of d)this._result.createdAddresses.add(g);let b=await this._stateManager.getAccount(this._env.address);if(!b)throw p("could not read contract account");if(this._env.contract=b,this._runState.gasRefund=h.execResult.gasRefund??m,h.createdAddress)return G(h.createdAddress.bytes)}return this._getReturnCode(h,!0)}async create2(e,s,r,n){return this.create(e,s,r,n)}async eofcreate(e,s,r,n,i){return this.create(e,s,r,n,i)}async selfDestruct(e){return this._selfDestruct(e)}async _selfDestruct(e){let s=I(this._env.address.bytes);this._result.selfdestruct.has(s)||this.refundGas(this.common.param("selfdestructRefundGas")),this._result.selfdestruct.set(s,e.toString());let r=Y(e.bytes,this._env.address.bytes),n=this._env.contract.balance;if(this.common.isActivatedEIP(7708)&&n>m&&!r){let a=Q(this._env.address.bytes,32),c=Q(e.bytes,32),f=Q(ce(n),32),u=[ba,[ku,a,c],f];this._result.logs.push(u)}let i=!1;if(!r){let a=await this._stateManager.getAccount(e);i=a===void 0||a.isEmpty(),a||(a=new Ne);let c=a.balance;a.balance+=n,await this.journal.putAccount(e,a),this.common.isActivatedEIP(7928)&&this._evm.blockLevelAccessList.addBalanceChange(e.toString(),a.balance,this._evm.blockLevelAccessList.blockAccessIndex,c)}if(this.common.isActivatedEIP(8037)&&!r&&i&&n>m){let a=this.common.param("stateBytesPerNewAccount"),c=this._env.block.header.gasLimit,f=qt(this.common,c),u=a*f;this.chargeStateGas(u,"SELFDESTRUCT new beneficiary")}let o=!this.common.isActivatedEIP(6780);if(o||(o=this._env.createdAddresses.has(this._env.address.toString()),o||(o=!r)),this.common.isActivatedEIP(8246)&&r&&(o=!1),this.common.isActivatedEIP(7708)&&!this.common.isActivatedEIP(8246)&&n>m&&r&&o){let a=Q(this._env.address.bytes,32),c=Q(ce(n),32),f=[ba,[Tu,a],c];this._result.logs.push(f)}if(o){let a=this._env.contract.balance;await this._stateManager.modifyAccountFields(this._env.address,{balance:m}),this.common.isActivatedEIP(7928)&&this._evm.blockLevelAccessList.addBalanceChange(this._env.address.toString(),m,this._evm.blockLevelAccessList.blockAccessIndex,a)}re(E.errorMessages.STOP)}log(e,s,r){(s<0||s>4)&&re(E.errorMessages.OUT_OF_RANGE),r.length!==s&&re(E.errorMessages.INTERNAL_ERROR);let n=[this._env.address.bytes,r,e];this._result.logs.push(n)}_getReturnCode(e,s=!1){return this._runState.env.eof===void 0||s?e.execResult.exceptionError?m:le:e.execResult.exceptionError!==void 0?e.execResult.exceptionError.error===E.errorMessages.REVERT?le:lt:m}};var xp=Ft(zt(),1),Xc=class{constructor(e,s){this.DEBUG=us("ethjs"),this._debug=(0,xp.default)("evm:journal"),this.cleanJournal(),this.journalHeight=0,this.stateManager=e,this.common=s}startReportingAccessList(){this.accessList=new Map}startReportingPreimages(){this.preimages=new Map}async putAccount(e,s){return this.touchAddress(e),this.stateManager.putAccount(e,s)}async deleteAccount(e){this.touchAddress(e),await this.stateManager.deleteAccount(e)}touchAddress(e){let s=e.toString().slice(2);this.touchAccount(s)}touchAccount(e){if(this.preimages!==void 0){let s=wt(e);if(this.stateManager.getAppliedKey===void 0)throw p("touchAccount: stateManager.getAppliedKey can not be undefined if preimage storing is enabled");let r=this.stateManager.getAppliedKey(s);this.preimages.set(I(r),s)}this.touched.has(e)||(this.touched.add(e),this.journalDiff[this.journalDiff.length-1][1][2].add(e))}async commit(){this.journalHeight--,this.journalDiff.push([this.journalHeight,[new Set,new Map,new Set]]),await this.stateManager.commit()}async checkpoint(){this.journalHeight++,this.journalDiff.push([this.journalHeight,[new Set,new Map,new Set]]),await this.stateManager.checkpoint()}async revert(){let e;for(let s=this.journalDiff.length-1;s>=0;s--){e=s;let[r,n]=this.journalDiff[s];if(r<this.journalHeight)break;let i=n[0],o=n[1],a=n[2];for(let c of i)this.journal.has(c)&&this.journal.delete(c);for(let[c,f]of o)if(this.journal.has(c)){let u=this.journal.get(c);for(let l of f)u.delete(l)}for(let c of a)c!==M0&&this.touched.delete(c)}this.journalDiff=this.journalDiff.slice(0,e+1),this.journalHeight--,await this.stateManager.revert()}cleanJournal(){this.journalHeight=0,this.journal=new Map,this.alwaysWarmJournal=new Map,this.touched=new Set,this.journalDiff=[[0,[new Set,new Map,new Set]]]}async cleanup(){if(this.common.gteHardfork(v.SpuriousDragon))for(let e of this.touched){let s=new ve(se(`0x${e}`)),r=await this.stateManager.getAccount(s);(r===void 0||r.isEmpty())&&(await this.deleteAccount(s),this.DEBUG&&this._debug(`Cleanup touched account address=${s} (>= SpuriousDragon)`))}this.cleanJournal(),delete this.accessList,delete this.preimages}addAlwaysWarmAddress(e,s=!1){let r=Sr(e);this.alwaysWarmJournal.has(r)||this.alwaysWarmJournal.set(r,new Set),s&&this.accessList!==void 0&&(this.accessList.has(r)||this.accessList.set(r,new Set))}addAlwaysWarmSlot(e,s,r=!1){let n=Sr(e);this.addAlwaysWarmAddress(n,r);let i=this.alwaysWarmJournal.get(n),o=Sr(s);i.add(o),r&&this.accessList!==void 0&&this.accessList.get(n).add(o)}isWarmedAddress(e){let s=Ae(e);return this.journal.has(s)||this.alwaysWarmJournal.has(s)}addWarmedAddress(e){let s=Ae(e);this.journal.has(s)||(this.journal.set(s,new Set),this.journalDiff[this.journalDiff.length-1][1][0].add(s)),this.accessList!==void 0&&(this.accessList.has(s)||this.accessList.set(s,new Set))}isWarmedStorage(e,s){let r=Ae(e),n=this.journal.get(r);return n===void 0?this.alwaysWarmJournal.has(r)?this.alwaysWarmJournal.get(r).has(Ae(s)):!1:n.has(Ae(s))?!0:this.alwaysWarmJournal.has(r)?this.alwaysWarmJournal.get(r).has(Ae(s)):!1}addWarmedStorage(e,s){let r=Ae(e),n=this.journal.get(r);n===void 0&&(this.addWarmedAddress(e),n=this.journal.get(r));let i=Ae(s);if(!n.has(i)){n.add(i);let a=this.journalDiff[this.journalDiff.length-1][1][1];a.has(r)||a.set(r,new Set),a.get(r).add(i)}this.accessList!==void 0&&this.accessList.get(r).add(i)}};var rx=3e7,nx=12,ix=rx/nx,qu=class{constructor(e){this.runTime=0,this.tag=e,this.startTime=performance.now()}pause(){this.runTime=this.runTime+performance.now()-this.startTime}unpause(){this.startTime=performance.now()}time(){return(performance.now()-this.startTime+this.runTime)/1e3}},Qc=class{constructor(){this.clear()}clear(){this.opcodes={},this.precompiles={}}getLogs(){function e(s){let r=[];for(let n in s){let i=s[n],o=i.gasUsed/i.time,a={calls:i.calls,totalTime:Math.round(i.time*1e6)/1e3,avgTimePerCall:Math.round(i.time/i.calls*1e6)/1e3,gasUsed:i.gasUsed,millionGasPerSecond:Math.round(o/1e3)/1e3,blocksPerSlot:Math.round(o/ix*1e3)/1e3,tag:n};i.dynamicGasUsed!==void 0&&(a.staticGas=i.staticGas,a.staticGasUsed=i.staticGas*i.calls,a.dynamicGasUsed=i.dynamicGasUsed),r.push(a)}return r.sort((n,i)=>i.millionGasPerSecond-n.millionGasPerSecond),r}return{opcodes:e(this.opcodes),precompiles:e(this.precompiles)}}hasTimer(){return this.currentTimer!==void 0}startTimer(e){if(this.currentTimer!==void 0)throw p("Cannot have two timers running at the same time");return this.currentTimer=new qu(e),this.currentTimer}pauseTimer(){let e=this.currentTimer;if(e===void 0)throw p("No timer to pause");return e.pause(),this.currentTimer=void 0,e}unpauseTimer(e){if(this.currentTimer!==void 0)throw p("Cannot unpause timer: another timer is already running");e.unpause(),this.currentTimer=e}stopTimer(e,s,r="opcodes",n,i){if(this.currentTimer===void 0||this.currentTimer!==e)throw p("Cannot stop timer: another timer is already running");let o=e.time(),a=e.tag;this.currentTimer=void 0;let c=this[r];c[a]===void 0&&(c[a]={calls:0,time:0,gasUsed:0});let f=c[a];f.calls++,f.time+=o,f.gasUsed+=s,r==="opcodes"&&(f.staticGas=n,f.dynamicGasUsed=(f.dynamicGasUsed??0)+i)}};var wp={1:{maxRefundQuotient:2,basefeeGas:2,expGas:10,expByteGas:10,keccak256Gas:30,keccak256WordGas:6,sloadGas:50,sstoreSetGas:2e4,sstoreResetGas:5e3,sstoreRefundGas:15e3,jumpdestGas:1,logGas:375,logDataGas:8,logTopicGas:375,createGas:32e3,callGas:40,callStipendGas:2300,callValueTransferGas:9e3,callNewAccountGas:25e3,selfdestructRefundGas:24e3,memoryGas:3,quadCoefficientDivGas:512,createDataGas:200,copyGas:3,ecRecoverGas:3e3,sha256Gas:60,sha256WordGas:12,ripemd160Gas:600,ripemd160WordGas:120,identityGas:15,identityWordGas:3,stopGas:0,addGas:3,mulGas:5,subGas:3,divGas:5,sdivGas:5,modGas:5,smodGas:5,addmodGas:8,mulmodGas:8,signextendGas:5,ltGas:3,gtGas:3,sltGas:3,sgtGas:3,eqGas:3,iszeroGas:3,andGas:3,orGas:3,xorGas:3,notGas:3,byteGas:3,addressGas:2,balanceGas:20,originGas:2,callerGas:2,callvalueGas:2,calldataloadGas:3,calldatasizeGas:2,calldatacopyGas:3,codesizeGas:2,codecopyGas:3,gaspriceGas:2,extcodesizeGas:20,extcodecopyGas:20,blockhashGas:20,coinbaseGas:2,timestampGas:2,numberGas:2,difficultyGas:2,gaslimitGas:2,slotnumGas:2,popGas:2,mloadGas:3,mstoreGas:3,mstore8Gas:3,sstoreGas:0,jumpGas:8,jumpiGas:10,pcGas:2,msizeGas:2,gasGas:2,pushGas:3,dupGas:3,swapGas:3,callcodeGas:40,returnGas:0,invalidGas:0,selfdestructGas:0,prevrandaoGas:0,stackLimit:1024},606:{delegatecallGas:40},608:{sloadGas:200,callGas:700,extcodesizeGas:700,extcodecopyGas:700,balanceGas:400,delegatecallGas:700,callcodeGas:700,selfdestructGas:5e3},607:{expByteGas:50,maxCodeSize:24576},609:{modexpGquaddivisorGas:20,bn254AddGas:500,bn254MulGas:4e4,bn254PairingGas:1e5,bn254PairingWordGas:8e4,revertGas:0,staticcallGas:700,returndatasizeGas:2,returndatacopyGas:3},1013:{netSstoreNoopGas:200,netSstoreInitGas:2e4,netSstoreCleanGas:5e3,netSstoreDirtyGas:200,netSstoreClearRefundGas:15e3,netSstoreResetRefundGas:4800,netSstoreResetClearRefundGas:19800,shlGas:3,shrGas:3,sarGas:3,extcodehashGas:400,create2Gas:32e3},1716:{netSstoreNoopGas:null,netSstoreInitGas:null,netSstoreCleanGas:null,netSstoreDirtyGas:null,netSstoreClearRefundGas:null,netSstoreResetRefundGas:null,netSstoreResetClearRefundGas:null},1679:{blake2RoundGas:1,bn254AddGas:150,bn254MulGas:6e3,bn254PairingGas:45e3,bn254PairingWordGas:34e3,sstoreSentryEIP2200Gas:2300,sstoreNoopEIP2200Gas:800,sstoreDirtyEIP2200Gas:800,sstoreInitEIP2200Gas:2e4,sstoreInitRefundEIP2200Gas:19200,sstoreCleanEIP2200Gas:5e3,sstoreCleanRefundEIP2200Gas:4200,sstoreClearRefundEIP2200Gas:15e3,balanceGas:700,extcodehashGas:700,chainidGas:2,selfbalanceGas:5,sloadGas:800},8024:{dupnGas:3,swapnGas:3,exchangeGas:3},1153:{tstoreGas:100,tloadGas:100},1559:{elasticityMultiplier:2},2565:{modexpGquaddivisorGas:3},2537:{bls12381G1AddGas:375,bls12381G1MulGas:12e3,bls12381G2AddGas:600,bls12381G2MulGas:22500,bls12381PairingBaseGas:37700,bls12381PairingPerPairGas:32600,bls12381MapG1Gas:5500,bls12381MapG2Gas:23800},2929:{coldsloadGas:2100,coldaccountaccessGas:2600,warmstoragereadGas:100,sstoreCleanEIP2200Gas:2900,sstoreNoopEIP2200Gas:100,sstoreDirtyEIP2200Gas:100,sstoreInitRefundEIP2200Gas:19900,sstoreCleanRefundEIP2200Gas:4900,callGas:0,callcodeGas:0,delegatecallGas:0,staticcallGas:0,balanceGas:0,extcodesizeGas:0,extcodecopyGas:0,extcodehashGas:0,sloadGas:0,sstoreGas:0},2935:{historyStorageAddress:"0x0000F90827F1C53A10CB7A02335B175320002935",historyServeWindow:8192,systemAddress:Cr},3198:{basefeeGas:2},3529:{maxRefundQuotient:5,selfdestructRefundGas:0,sstoreClearRefundEIP2200Gas:4800},3855:{push0Gas:2},3860:{initCodeWordGas:2,maxInitCodeSize:49152},4200:{rjumpGas:2,rjumpiGas:4,rjumpvGas:4},4399:{prevrandaoGas:2},4750:{callfGas:5,retfGas:3},4844:{kzgPointEvaluationPrecompileGas:5e4,blobhashGas:3,blobCommitmentVersionKzg:1,fieldElementsPerBlob:4096},5656:{mcopyGas:3},6206:{jumpfGas:5},7069:{extcallGas:0,extdelegatecallGas:0,extstaticcallGas:0,returndataloadGas:3,minRetainedGas:5e3,minCalleeGas:2300},7480:{dataloadGas:4,dataloadnGas:3,datasizeGas:2,datacopyGas:3},7516:{blobbasefeeGas:2},7620:{eofcreateGas:32e3,returncontractGas:0},7939:{clzGas:5},2780:{txValueCost:6e3,transferLogCost:1756,txRecipientAccessGas:3e3},7954:{maxCodeSize:65536,maxInitCodeSize:131072},8037:{createGas:11e3,create2Gas:11e3,callNewAccountGas:0,createDataGas:0,codeDepositHashWordGas:6,costPerStateByte:1530,stateBytesPerStorageSet:64,stateBytesPerNewAccount:120,stateBytesPerAuthBase:23,systemMaxSstoresPerCall:16},8038:{coldsloadGas:2100,coldaccountaccessGas:3e3,storageWriteGas:1e4,refundStorageClearGas:11616,callValueTransferGas:11300,accountWriteGas:9e3,createGas:12e3,create2Gas:12e3}};var De=(t,e,s)=>(t._debug!==void 0&&t._debug(`Run ${s} precompile data=${Xt(t.data)} length=${t.data.length} gasLimit=${t.gasLimit} gasUsed=${e}`),t.gasLimit<e?(t._debug!==void 0&&t._debug(`${s} failed: OOG`),!1):!0),Bn=(t,e,s)=>t.data.length!==e?(t._debug!==void 0&&t._debug(`${s} failed: Invalid input length length=${t.data.length} (expected: ${e})`),!1):!0,kn=(t,e,s)=>t.data.length%e!==0?(t._debug!==void 0&&t._debug(`${s} failed: Invalid input length length=${t.data.length} (expected: ${e}*k bytes)`),!1):!0;var ox=BigInt("52435875175126190479447740508185965837690552500527637822603658699938581184513"),Ep=Q(ce(ox),32);async function Ku(t){let e=Ge("0a");if(t.common.customCrypto?.kzg===void 0)throw p("kzg not initialized");let s=t.common.param("kzgPointEvaluationPrecompileGas");if(!De(t,s,e))return Ie(t.gasLimit);if(t.data.length!==192)return Se(new E(E.errorMessages.INVALID_INPUT_LENGTH),t.gasLimit);let r=Number(t.common.param("blobCommitmentVersionKzg")),n=t.common.param("fieldElementsPerBlob"),i=I(t.data.subarray(0,32)),o=I(t.data.subarray(32,64)),a=I(t.data.subarray(64,96)),c=I(t.data.subarray(96,144)),f=I(t.data.subarray(144,192));if(xc(c,r)!==i)return t._debug!==void 0&&t._debug(`${e} failed: INVALID_COMMITMENT`),Se(new E(E.errorMessages.INVALID_COMMITMENT),t.gasLimit);t._debug!==void 0&&t._debug(`${e}: proof verification with commitment=${c} z=${o} y=${a} kzgProof=${f}`);try{if(t.common.customCrypto?.kzg?.verifyProof(c,o,a,f)===!1)return Se(new E(E.errorMessages.INVALID_PROOF),t.gasLimit)}catch(l){let d=l instanceof Error?l:typeof l=="object"&&l!==null&&"message"in l?new Error(String(l.message)):new Error(String(l));return d.message.includes("C_KZG_BADARGS")===!0?(t._debug!==void 0&&t._debug(`${e} failed: INVALID_INPUTS`),Se(new E(E.errorMessages.INVALID_INPUTS),t.gasLimit)):(t._debug!==void 0&&t._debug(`${e} failed: Unknown error - ${d.message}`),Se(new E(E.errorMessages.REVERT),t.gasLimit))}let u=Q(ce(n),32);return t._debug!==void 0&&t._debug(`${e} return fieldElements=${I(u)} modulus=${I(Ep)}`),{executionGasUsed:s,returnValue:ge(u,Ep)}}var Ea=BigInt("0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaab"),Ds=128,js=256,ju=new Uint8Array(Ds),Wu=new Uint8Array(js),Yu=new Uint8Array(32),Zu=ge(new Uint8Array(31),se("0x01")),_p=[[1,1e3],[2,949],[3,848],[4,797],[5,764],[6,750],[7,738],[8,728],[9,719],[10,712],[11,705],[12,698],[13,692],[14,687],[15,682],[16,677],[17,673],[18,669],[19,665],[20,661],[21,658],[22,654],[23,651],[24,648],[25,645],[26,642],[27,640],[28,637],[29,635],[30,632],[31,630],[32,627],[33,625],[34,623],[35,621],[36,619],[37,617],[38,615],[39,613],[40,611],[41,609],[42,608],[43,606],[44,604],[45,603],[46,601],[47,599],[48,598],[49,596],[50,595],[51,593],[52,592],[53,591],[54,589],[55,588],[56,586],[57,585],[58,584],[59,582],[60,581],[61,580],[62,579],[63,577],[64,576],[65,575],[66,574],[67,573],[68,572],[69,570],[70,569],[71,568],[72,567],[73,566],[74,565],[75,564],[76,563],[77,562],[78,561],[79,560],[80,559],[81,558],[82,557],[83,556],[84,555],[85,554],[86,553],[87,552],[88,551],[89,550],[90,549],[91,548],[92,547],[93,547],[94,546],[95,545],[96,544],[97,543],[98,542],[99,541],[100,540],[101,540],[102,539],[103,538],[104,537],[105,536],[106,536],[107,535],[108,534],[109,533],[110,532],[111,532],[112,531],[113,530],[114,529],[115,528],[116,528],[117,527],[118,526],[119,525],[120,525],[121,524],[122,523],[123,522],[124,522],[125,521],[126,520],[127,520],[128,519]],Ap=[[1,1e3],[2,1e3],[3,923],[4,884],[5,855],[6,832],[7,812],[8,796],[9,782],[10,770],[11,759],[12,749],[13,740],[14,732],[15,724],[16,717],[17,711],[18,704],[19,699],[20,693],[21,688],[22,683],[23,679],[24,674],[25,670],[26,666],[27,663],[28,659],[29,655],[30,652],[31,649],[32,646],[33,643],[34,640],[35,637],[36,634],[37,632],[38,629],[39,627],[40,624],[41,622],[42,620],[43,618],[44,615],[45,613],[46,611],[47,609],[48,607],[49,606],[50,604],[51,602],[52,600],[53,598],[54,597],[55,595],[56,593],[57,592],[58,590],[59,589],[60,587],[61,586],[62,584],[63,583],[64,582],[65,580],[66,579],[67,578],[68,576],[69,575],[70,574],[71,573],[72,571],[73,570],[74,569],[75,568],[76,567],[77,566],[78,565],[79,563],[80,562],[81,561],[82,560],[83,559],[84,558],[85,557],[86,556],[87,555],[88,554],[89,553],[90,552],[91,552],[92,551],[93,550],[94,549],[95,548],[96,547],[97,546],[98,545],[99,545],[100,544],[101,543],[102,542],[103,541],[104,541],[105,540],[106,539],[107,538],[108,537],[109,537],[110,536],[111,535],[112,535],[113,534],[114,533],[115,532],[116,532],[117,531],[118,530],[119,530],[120,529],[121,528],[122,528],[123,527],[124,526],[125,526],[126,525],[127,524],[128,524]];/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var ax=BigInt(0),_a=BigInt(1),Ip=BigInt(2),Eo=BigInt(3);function cx(t){let e=[];for(;t>_a;t>>=_a)(t&_a)===ax?e.unshift(0):(t&Eo)===Eo?(e.unshift(-1),t+=_a):e.unshift(1);return e}function Ju(t){if(!Array.isArray(t)||t.length===0)throw new Error("expected non-empty array")}function fx(t,e,s,r){if(ft(t,{Fp:"object",Fr:"object",Fp2:"object",Fp12:"object"},{Fp6:"object"},"fields"),typeof e!="function")throw new TypeError('"G1_Point" expected point constructor, got type='+typeof e);if(typeof s!="function")throw new TypeError('"G2_Point" expected point constructor, got type='+typeof s);ft(r,{ateLoopSize:"bigint",xNegative:"boolean",twistType:"string"},{randomBytes:"function",postPrecompute:"function"},"params");let{Fp:n,Fr:i,Fp2:o,Fp12:a}=t,{twistType:c,ateLoopSize:f,xNegative:u}=r,l=xe(r,"postPrecompute");if(f<=_a)throw new RangeError('"params.ateLoopSize" expected magnitude > 1');let d=(q,Z)=>({c0:q,c1:Z}),h=({c0:q,c1:Z})=>Object.freeze({c0:q,c1:Z}),b=(q,Z)=>d(n.add(q.c0,Z.c0),n.add(q.c1,Z.c1)),g=(q,Z)=>d(n.sub(q.c0,Z.c0),n.sub(q.c1,Z.c1)),y=(q,Z)=>{let K=n.mul(q.c0,Z.c0),D=n.mul(q.c1,Z.c1);return d(n.sub(K,D),n.sub(n.mul(n.add(q.c0,q.c1),n.add(Z.c0,Z.c1)),n.add(K,D)))},w=(q,Z)=>d(n.mul(q.c0,Z),n.mul(q.c1,Z)),_=q=>o.mulByNonresidue(q),R=({c0:q,c1:Z},K,D,ee,C,k)=>{let N=w(D,C),V=w(ee,k),{c0:J,c1:X,c2:te}=q,{c0:ae,c1:ne,c2:Te}=Z,W=y(J,K),oe=y(X,N),ke=b(_(g(y(b(X,te),N),oe)),W),Ce=g(g(y(b(K,N),b(J,X)),W),oe),Oe=b(g(y(b(J,te),K),W),oe),ye=_(y(Te,V)),Le=y(ae,V),Ue=y(ne,V),st=b(J,ae),pt=b(X,ne),Ot=b(te,Te),yt=b(N,V),qe=y(st,K),Ke=y(pt,yt),as=b(_(g(y(b(pt,Ot),yt),Ke)),qe),fd=g(g(y(b(K,yt),b(st,pt)),qe),Ke),dd=b(g(y(b(st,Ot),K),qe),Ke);return Object.freeze({c0:Object.freeze({c0:h(b(_(Ue),ke)),c1:h(b(ye,Ce)),c2:h(b(Le,Oe))}),c1:Object.freeze({c0:h(g(g(as,ke),ye)),c1:h(g(g(fd,Ce),Le)),c2:h(g(g(dd,Oe),Ue))})})},x=({c0:q,c1:Z},K,D,ee,C,k)=>{let N=w(K,k),V=w(D,C),{c0:J,c1:X,c2:te}=q,{c0:ae,c1:ne,c2:Te}=Z,W=y(J,N),oe=y(X,N),ke=y(te,N),Ce=y(ae,V),Oe=y(ne,ee),ye=b(_(g(y(b(ne,Te),ee),Oe)),Ce),Le=g(g(y(b(V,ee),b(ae,ne)),Ce),Oe),Ue=b(g(y(b(ae,Te),V),Ce),Oe),st=b(J,ae),pt=b(X,ne),Ot=b(te,Te),yt=b(N,V),qe=y(st,yt),Ke=y(pt,ee),as=b(_(g(y(b(pt,Ot),ee),Ke)),qe),fd=g(g(y(b(yt,ee),b(st,pt)),qe),Ke),dd=b(g(y(b(st,Ot),yt),qe),Ke);return Object.freeze({c0:Object.freeze({c0:h(b(_(Ue),W)),c1:h(b(ye,oe)),c2:h(b(Le,ke))}),c1:Object.freeze({c0:h(g(g(as,W),ye)),c1:h(g(g(fd,oe),Le)),c2:h(g(g(dd,ke),Ue))})})},S;if(c==="multiplicative")S=(q,Z,K,D,ee,C)=>R(D,q,Z,K,ee,C);else if(c==="divisive")S=(q,Z,K,D,ee,C)=>x(D,K,Z,q,ee,C);else throw new Error("bls: unknown twist type");let P=o.div(o.ONE,o.mul(o.ONE,Ip));function H(q,Z,K,D){let ee=o.sqr(K),C=o.sqr(D),k=o.mulByB(o.mul(C,Eo)),N=o.mul(k,Eo),V=o.sub(o.sub(o.sqr(o.add(K,D)),C),ee),J=o.sub(k,ee),X=o.mul(o.sqr(Z),Eo),te=o.neg(V);return q.push([J,X,te]),Z=o.mul(o.mul(o.mul(o.sub(ee,N),Z),K),P),K=o.sub(o.sqr(o.mul(o.add(ee,N),P)),o.mul(o.sqr(k),Eo)),D=o.mul(ee,V),{Rx:Z,Ry:K,Rz:D}}function T(q,Z,K,D,ee,C){let k=o.sub(K,o.mul(C,D)),N=o.sub(Z,o.mul(ee,D)),V=o.sub(o.mul(k,ee),o.mul(N,C)),J=o.neg(k),X=N;q.push([V,J,X]);let te=o.sqr(N),ae=o.mul(te,N),ne=o.mul(te,Z),Te=o.add(o.sub(ae,o.mul(ne,Ip)),o.mul(o.sqr(k),D));return Z=o.mul(N,Te),K=o.sub(o.mul(o.sub(ne,Te),k),o.mul(ae,K)),D=o.mul(D,ae),{Rx:Z,Ry:K,Rz:D}}let U=cx(f),O=q=>{if(!(q instanceof s))throw new TypeError('"point" expected G2 point, got type='+typeof q);let Z=q,{x:K,y:D}=Z.toAffine(),ee=K,C=D,k=o.neg(D),N=ee,V=C,J=o.ONE,X=[];for(let te of U){let ae=[];({Rx:N,Ry:V,Rz:J}=H(ae,N,V,J)),te&&({Rx:N,Ry:V,Rz:J}=T(ae,N,V,J,ee,te===-1?k:C)),X.push(ae)}if(l){let te=X[X.length-1];l(N,V,J,ee,C,T.bind(null,te))}return X};function L(q,Z=!1){xt(Z,"withFinalExponent"),vs(q,"pairs",(D,ee)=>{if(vs(D,ee),D.length!==3)throw new TypeError(`"${ee}" expected precompute tuple`);vs(D[0],ee+"[0]")});let K=a.ONE;if(q.length){let D=q[0][0].length;for(let ee=0;ee<D;ee++){ee!==0&&(K=a.sqr(K));for(let[C,k,N]of q)for(let[V,J,X]of C[ee])K=S(V,J,X,K,k,N)}}return u&&(K=a.conjugate(K)),Z?a.finalExponentiate(K):K}function F(q,Z=!0){xt(Z,"withFinalExponent"),vs(q,"pairs");let K=[];for(let D=0;D<q.length;D++){let ee=q[D];ft(ee,{g1:"object",g2:"object"},{},"pairs["+D+"]");let{g1:C,g2:k}=ee;if(!(C instanceof e))throw new TypeError('"pairs['+D+'].g1" expected G1 point, got type='+typeof C);if(!(k instanceof s))throw new TypeError('"pairs['+D+'].g2" expected G2 point, got type='+typeof k);if(C.is0()||k.is0())throw new Error("pairing is not available for ZERO point");C.assertValidity(),k.assertValidity();let N=C.toAffine();K.push([O(k),N.x,N.y])}return L(K,Z)}function pe(q,Z,K=!0){if(!(q instanceof e))throw new TypeError('"Q" expected G1 point, got type='+typeof q);if(!(Z instanceof s))throw new TypeError('"P" expected G2 point, got type='+typeof Z);return F([{g1:q,g2:Z}],K)}let Ee={seed:qi(i.ORDER)},A=xe(r,"randomBytes")??Jr,B=q=>(q=q===void 0?A(Ee.seed):q,Re(q,Ee.seed,"seed"),Ki(q,i.ORDER));return Object.freeze(Ee),{lengths:Ee,Fr:i,Fp12:a,millerLoopBatch:L,pairing:pe,pairingBatch:F,calcPairingPrecomputes:O,randomSecretKey:B}}function Bp(t,e,s,r,n,i){let{Fr:o,Fp12:a,pairingBatch:c,randomSecretKey:f,lengths:u}=t;i||(i={fromBytes:rr,fromHex:rr,toBytes:rr,toHex:rr});let l=Object.freeze({...i});function d(x){return x instanceof e?x:e.fromBytes(x)}function h(x){return x instanceof s?x:l.fromBytes(x)}let b,g;function y(x){if(x instanceof e)return x;if(Re(x,void 0,"publicKey"),b===void 0){let S=e.BASE;b=[S.toBytes(!0).length,S.toBytes(!1).length]}if(!b.includes(x.length))throw new RangeError(`"publicKey" expected Uint8Array of length ${b.join(" or ")}, got length=${x.length}`);try{return e.fromBytes(x)}catch{return}}function w(x){if(x instanceof s)return x;Re(x,void 0,"signature"),g===void 0&&(g=l.toBytes(s.BASE).length),Re(x,g,"signature");try{return l.fromBytes(x)}catch{return}}function _(x){if(!(x instanceof s))throw new Error(`expected valid message hashed to ${r?"G1":"G2"} curve`);return x}let R=r?(x,S)=>({g1:S,g2:x}):(x,S)=>({g1:x,g2:S});return Object.freeze({lengths:Object.freeze({...u,secretKey:o.BYTES}),keygen(x){let S=f(x),P=this.getPublicKey(S);return{secretKey:S,publicKey:P}},getPublicKey(x){let S;try{S=e.Fn.fromBytes(x)}catch(P){throw new Error("invalid private key: "+typeof x,{cause:P})}return e.BASE.multiply(S)},sign(x,S,P){if(P!=null)throw new Error("sign() expects 2 arguments");let H=e.Fn.fromBytes(S);return _(x).assertValidity(),x.multiply(H)},verify(x,S,P,H){if(H!=null)throw new Error("verify() expects 3 arguments");let T=w(x),U=y(P),O=_(S);if(T===void 0||U===void 0)return!1;let L=U.negate(),F=e.BASE;try{let pe=c([R(L,O),R(F,T)]);return a.eql(pe,a.ONE)}catch{return!1}},verifyBatch(x,S){Ju(S);let P=w(x),H=S.map(pe=>_(pe.message)),T=S.map(pe=>y(pe.publicKey));if(P===void 0||T.includes(void 0))return!1;let U=T,O=new Map;for(let pe=0;pe<U.length;pe++){let Ee=U[pe],A=H[pe],B=O.get(A);B===void 0&&(B=[],O.set(A,B)),B.push(Ee)}let L=[],F=e.BASE;try{for(let[pe,Ee]of O){if(Ee.length>1)for(let B of Ee){if(B.is0())return!1;B.assertValidity()}let A=Ee.reduce((B,q)=>B.add(q));if(Ee.length>1&&A.is0()){if(pe.is0())return!1;pe.assertValidity();continue}L.push(R(A,pe))}return L.push(R(F.negate(),P)),a.eql(c(L),a.ONE)}catch{return!1}},aggregatePublicKeys(x){Ju(x),x=x.map(P=>d(P));let S=x.reduce((P,H)=>P.add(H),e.ZERO);return S.assertValidity(),S.is0()?e.ZERO:S},aggregateSignatures(x){Ju(x),x=x.map(P=>h(P));let S=x.reduce((P,H)=>P.add(H),s.ZERO);return S.assertValidity(),S.is0()?s.ZERO:S},hash(x,S){return Re(x),n(x,S===void 0?void 0:{DST:S})},Signature:Object.freeze({...l})})}function Xu(t,e,s,r){let{Fp:n,Fr:i,Fp2:o,Fp12:a}=t,c=xe(t,"Fp6"),f={Point:e},u={Point:s},l=fx(t,e,s,r),{millerLoopBatch:d,pairing:h,pairingBatch:b,calcPairingPrecomputes:g,randomSecretKey:y,lengths:w}=l;return f.Point.BASE.precompute(4),Object.freeze(f),Object.freeze(u),Object.freeze({lengths:Object.freeze(w),millerLoopBatch:d,pairing:h,pairingBatch:b,G1:f,G2:u,fields:Object.freeze({Fr:i,Fp:n,Fp2:o,Fp6:c,Fp12:a}),params:Object.freeze({ateLoopSize:r.ateLoopSize,xNegative:r.xNegative,twistType:r.twistType,postPrecompute:xe(r,"postPrecompute")}),utils:Object.freeze({randomSecretKey:y,calcPairingPrecomputes:g})})}function dx(t,e,s,r,n){let i=Xu(t,e,s,r);ft(n,{hasherOpts:"object",hasherOptsG1:"object",hasherOptsG2:"object"},{mapToG1:"function",mapToG2:"function"},"hasherParams");let o=Rd(e,xe(n,"mapToG1")??rr,{...n.hasherOpts,...n.hasherOptsG1}),a=Rd(s,xe(n,"mapToG2")??rr,{...n.hasherOpts,...n.hasherOptsG2});return Object.freeze({...i,G1:o,G2:a})}function kp(t,e,s,r,n,i){let o=dx(t,e,s,r,n),a={...o,Fr:o.fields.Fr,Fp12:o.fields.Fp12,calcPairingPrecomputes:o.utils.calcPairingPrecomputes,randomSecretKey:o.utils.randomSecretKey},c=Bp(a,e,s,!1,o.G2.hashToCurve,i===void 0?void 0:xe(i,"LongSignature")),f=Bp(a,s,e,!0,o.G1.hashToCurve,i===void 0?void 0:xe(i,"ShortSignature"));return Object.freeze({...o,longSignatures:c,shortSignatures:f})}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var Qu=BigInt(0),Tn=BigInt(1),Kt=BigInt(2),tf=BigInt(3),ux=BigInt(6),lx=BigInt(12),wi=t=>!!t&&typeof t=="object";function Sp(t,e,s,r,n=1,i){Zt(n,"num"),Zt(r,"degree");let o=i===void 0?r:i;Zt(o,"divisor");let a=t;if(typeof s!="bigint"||s<=Tn)throw new Error("calcFrobeniusCoefficients: expected valid modulus, got "+s);if(r<=0)throw new Error("calcFrobeniusCoefficients: expected positive degree, got "+r);if(n<=0)throw new Error("calcFrobeniusCoefficients: expected positive row count, got "+n);if(o<=0)throw new Error("calcFrobeniusCoefficients: expected positive divisor, got "+o);let c=BigInt(o),f=s**BigInt(r),u=[];for(let l=0;l<n;l++){let d=BigInt(l+1),h=[];for(let b=0,g=Tn;b<r;b++){let y=d*g-d;if(y%c)throw new Error("calcFrobeniusCoefficients: inexact tower exponent");let w=y/c%f;h.push(a.pow(e,w)),g*=s}u.push(h)}return u}function sf(t,e,s){if(cs(t),cs(e),ft(e,{Fp:"object",frobeniusMap:"function",fromBigTuple:"function",mulByB:"function",mulByNonresidue:"function",reim:"function",Fp4Square:"function",NONRESIDUE:"object"},{}),!wi(s)||Array.isArray(s))throw new TypeError('"base" expected Fp2 element, got type='+typeof s);if(!e.isValid(s))throw new RangeError('"base" expected valid Fp2 element');let r=e.pow(s,(t.ORDER-Tn)/tf),n=e.pow(s,(t.ORDER-Tn)/Kt);function i(d,h){let b=e.mul(e.frobeniusMap(d,1),r),g=e.mul(e.frobeniusMap(h,1),n);return[b,g]}let o=e.pow(s,(t.ORDER**Kt-Tn)/tf),a=e.pow(s,(t.ORDER**Kt-Tn)/Kt);if(!e.eql(a,e.neg(e.ONE)))throw new Error("psiFrobenius: PSI2_Y!==-1");function c(d,h){return[e.mul(d,o),e.neg(h)]}let f=d=>(h,b)=>{if(typeof h!="function")throw new TypeError('"c" expected point constructor, got type='+typeof h);if(en(h),!(b instanceof h))throw new TypeError('"P" expected Point instance, got type='+typeof b);let g=b.toAffine(),y=d(g.x,g.y);return h.fromAffine({x:y[0],y:y[1]})},u=f(i),l=f(c);return{psi:i,psi2:c,G2psi:u,G2psi2:l,PSI_X:r,PSI_Y:n,PSI2_X:o,PSI2_Y:a}}var el=class{ORDER;BITS;BYTES;isLE;ZERO;ONE;Fp;NONRESIDUE;mulByB;Fp_NONRESIDUE;Fp_div2;constructor(e,s={}){let r=xe(s,"NONRESIDUE")??BigInt(-1),n=xe(s,"FP2_NONRESIDUE"),i=xe(s,"Fp2mulByB"),o=e.ORDER,a=o*o;if(this.Fp=e,this.ORDER=a,this.BITS=xs(a),this.BYTES=2*e.BYTES,this.isLE=e.isLE,this.ZERO=this.create({c0:e.ZERO,c1:e.ZERO}),this.ONE=this.create({c0:e.ONE,c1:e.ZERO}),this.Fp_NONRESIDUE=e.create(r),this.Fp_NONRESIDUE!==e.neg(e.ONE)||(o&tf)!==tf)throw new RangeError("invalid NONRESIDUE: expected -1 with ORDER % 4 = 3");this.Fp_div2=e.div(e.ONE,Kt),this.NONRESIDUE=this.create({c0:n[0],c1:n[1]}),this.mulByB=c=>{let{c0:f,c1:u}=i(c);return Object.freeze({c0:f,c1:u})},Object.freeze(this)}fromBigTuple(e){if(!Array.isArray(e)||e.length!==2)throw new Error("invalid Fp2.fromBigTuple");let[s,r]=e;if(typeof s!="bigint"||typeof r!="bigint")throw new TypeError("invalid Fp2.fromBigTuple");let n={c0:s,c1:r};if(!this.isValid(n))throw new RangeError("invalid Fp2.fromBigTuple: out of range");return Object.freeze(n)}create(e){let{Fp:s}=this,r=s.create(e.c0),n=s.create(e.c1);return Object.freeze({c0:r,c1:n})}isValid(e){if(!wi(e))throw new TypeError("invalid field element: expected object, got "+typeof e);let{c0:s,c1:r}=e,{Fp:n}=this;return n.isValid(s)&&n.isValid(r)}is0(e){if(!wi(e))return!1;let{c0:s,c1:r}=e,{Fp:n}=this;return n.is0(s)&&n.is0(r)}isValidNot0(e){return!this.is0(e)&&this.isValid(e)}eql({c0:e,c1:s},{c0:r,c1:n}){let{Fp:i}=this;return i.eql(e,r)&&i.eql(s,n)}neg({c0:e,c1:s}){let{Fp:r}=this;return Object.freeze({c0:r.neg(e),c1:r.neg(s)})}pow(e,s){return Xa(this,e,s)}invertBatch(e){return Ar(this,e,!0)}add(e,s){let{Fp:r}=this,{c0:n,c1:i}=e,{c0:o,c1:a}=s;return Object.freeze({c0:r.add(n,o),c1:r.add(i,a)})}sub({c0:e,c1:s},{c0:r,c1:n}){let{Fp:i}=this;return Object.freeze({c0:i.sub(e,r),c1:i.sub(s,n)})}mul({c0:e,c1:s},r){let{Fp:n}=this;if(typeof r=="bigint")return Object.freeze({c0:n.mul(e,r),c1:n.mul(s,r)});let{c0:i,c1:o}=r,a=n.mul(e,i),c=n.mul(s,o),f=n.sub(a,c),u=n.sub(n.mul(n.add(e,s),n.add(i,o)),n.add(a,c));return Object.freeze({c0:f,c1:u})}sqr({c0:e,c1:s}){let{Fp:r}=this,n=r.add(e,s),i=r.sub(e,s),o=r.add(e,e);return Object.freeze({c0:r.mul(n,i),c1:r.mul(o,s)})}addN(e,s){return this.add(e,s)}subN(e,s){return this.sub(e,s)}mulN(e,s){return this.mul(e,s)}sqrN(e){return this.sqr(e)}div(e,s){let{Fp:r}=this;return this.mul(e,typeof s=="bigint"?r.inv(r.create(s)):this.inv(s))}_invCT({c0:e,c1:s}){let{Fp:r}=this,n=r.pow(r.create(e*e+s*s),r.ORDER-Kt);return Object.freeze({c0:r.mul(n,r.create(e)),c1:r.mul(n,r.create(-s))})}inv({c0:e,c1:s}){let{Fp:r}=this,n=r.inv(r.create(e*e+s*s));return Object.freeze({c0:r.mul(n,r.create(e)),c1:r.mul(n,r.create(-s))})}sqrt(e){let{Fp:s}=this,r=this,{c0:n,c1:i}=e;if(s.is0(i))return zi(s,n)===1?r.create({c0:s.sqrt(n),c1:s.ZERO}):r.create({c0:s.ZERO,c1:s.sqrt(s.div(n,this.Fp_NONRESIDUE))});let o=s.sqrt(s.sub(s.sqr(n),s.mul(s.sqr(i),this.Fp_NONRESIDUE))),a=s.mul(s.add(o,n),this.Fp_div2);zi(s,a)===-1&&(a=s.sub(a,o));let f=s.sqrt(a),u=r.create({c0:f,c1:s.div(s.mul(i,this.Fp_div2),f)});if(!r.eql(r.sqr(u),e))throw new Error("Cannot find square root");let l=u,d=r.neg(l),{re:h,im:b}=r.reim(l),{re:g,im:y}=r.reim(d);return b>y||b===y&&h>g?l:d}isOdd(e){let{re:s,im:r}=this.reim(e),n=s%Kt,i=s===Qu,o=r%Kt;return BigInt(n||i&&o)==Tn}fromBytes(e){let{Fp:s}=this;if(Re(e),e.length!==this.BYTES)throw new Error("fromBytes invalid length="+e.length);return this.create({c0:s.fromBytes(e.subarray(0,s.BYTES)),c1:s.fromBytes(e.subarray(s.BYTES))})}toBytes({c0:e,c1:s}){return ct(this.Fp.toBytes(e),this.Fp.toBytes(s))}cmov({c0:e,c1:s},{c0:r,c1:n},i){let{Fp:o}=this;return this.create({c0:o.cmov(e,r,i),c1:o.cmov(s,n,i)})}reim({c0:e,c1:s}){return{re:e,im:s}}Fp4Square(e,s){let r=this,n=r.sqr(e),i=r.sqr(s);return{first:r.add(r.mulByNonresidue(i),n),second:r.sub(r.sub(r.sqr(r.add(e,s)),n),i)}}mulByNonresidue({c0:e,c1:s}){let{Fp:r,NONRESIDUE:n}=this;return n.c0===r.ONE&&n.c1===r.ONE?Object.freeze({c0:r.sub(e,s),c1:r.add(e,s)}):n.c1===r.ONE?Object.freeze({c0:r.sub(r.mul(e,n.c0),s),c1:r.add(e,r.mul(s,n.c0))}):this.mul({c0:e,c1:s},n)}frobeniusMap(e,s){let{c0:r,c1:n}=e,{Fp:i}=this;return Object.freeze({c0:r,c1:s%2===0?n:i.neg(n)})}},tl=class{ORDER;BITS;BYTES;isLE;ZERO;ONE;Fp2;constructor(e){this.Fp2=e,this.ORDER=e.Fp.ORDER**ux,this.BITS=3*e.BITS,this.BYTES=3*e.BYTES,this.isLE=e.isLE,this.ZERO=this.create({c0:e.ZERO,c1:e.ZERO,c2:e.ZERO}),this.ONE=this.create({c0:e.ONE,c1:e.ZERO,c2:e.ZERO}),Object.freeze(this)}get FROBENIUS_COEFFICIENTS_1(){let e=ef.get(this);if(e)return e[0];let{Fp2:s}=this,{Fp:r}=s,n=Sp(s,s.NONRESIDUE,r.ORDER,6,2,3),i=[Object.freeze(n[0]),Object.freeze(n[1])];return ef.set(this,i),i[0]}get FROBENIUS_COEFFICIENTS_2(){let e=ef.get(this);return e?e[1]:(this.FROBENIUS_COEFFICIENTS_1,ef.get(this)[1])}add({c0:e,c1:s,c2:r},{c0:n,c1:i,c2:o}){let{Fp2:a}=this;return Object.freeze({c0:a.add(e,n),c1:a.add(s,i),c2:a.add(r,o)})}sub({c0:e,c1:s,c2:r},{c0:n,c1:i,c2:o}){let{Fp2:a}=this;return Object.freeze({c0:a.sub(e,n),c1:a.sub(s,i),c2:a.sub(r,o)})}mul({c0:e,c1:s,c2:r},n){let{Fp2:i}=this;if(typeof n=="bigint")return Object.freeze({c0:i.mul(e,n),c1:i.mul(s,n),c2:i.mul(r,n)});let{c0:o,c1:a,c2:c}=n,f=i.mul(e,o),u=i.mul(s,a),l=i.mul(r,c);return Object.freeze({c0:i.add(f,i.mulByNonresidue(i.sub(i.mul(i.add(s,r),i.add(a,c)),i.add(u,l)))),c1:i.add(i.sub(i.mul(i.add(e,s),i.add(o,a)),i.add(f,u)),i.mulByNonresidue(l)),c2:i.sub(i.add(u,i.mul(i.add(e,r),i.add(o,c))),i.add(f,l))})}sqr({c0:e,c1:s,c2:r}){let{Fp2:n}=this,i=n.sqr(e),o=n.mul(n.mul(e,s),Kt),a=n.mul(n.mul(s,r),Kt),c=n.sqr(r);return Object.freeze({c0:n.add(n.mulByNonresidue(a),i),c1:n.add(n.mulByNonresidue(c),o),c2:n.sub(n.sub(n.add(n.add(o,n.sqr(n.add(n.sub(e,s),r))),a),i),c)})}addN(e,s){return this.add(e,s)}subN(e,s){return this.sub(e,s)}mulN(e,s){return this.mul(e,s)}sqrN(e){return this.sqr(e)}create(e){let{Fp2:s}=this,r=s.create(e.c0),n=s.create(e.c1),i=s.create(e.c2);return Object.freeze({c0:r,c1:n,c2:i})}isValid(e){if(!wi(e))throw new TypeError("invalid field element: expected object, got "+typeof e);let{c0:s,c1:r,c2:n}=e,{Fp2:i}=this;return i.isValid(s)&&i.isValid(r)&&i.isValid(n)}is0(e){if(!wi(e))return!1;let{c0:s,c1:r,c2:n}=e,{Fp2:i}=this;return i.is0(s)&&i.is0(r)&&i.is0(n)}isValidNot0(e){return!this.is0(e)&&this.isValid(e)}neg({c0:e,c1:s,c2:r}){let{Fp2:n}=this;return Object.freeze({c0:n.neg(e),c1:n.neg(s),c2:n.neg(r)})}eql({c0:e,c1:s,c2:r},{c0:n,c1:i,c2:o}){let{Fp2:a}=this;return a.eql(e,n)&&a.eql(s,i)&&a.eql(r,o)}sqrt(e){return rr()}div(e,s){let{Fp2:r}=this,{Fp:n}=r;return this.mul(e,typeof s=="bigint"?n.inv(n.create(s)):this.inv(s))}pow(e,s){return Xa(this,e,s)}invertBatch(e){return Ar(this,e,!0)}inv({c0:e,c1:s,c2:r}){let{Fp2:n}=this,i=n.sub(n.sqr(e),n.mulByNonresidue(n.mul(r,s))),o=n.sub(n.mulByNonresidue(n.sqr(r)),n.mul(e,s)),a=n.sub(n.sqr(s),n.mul(e,r)),c=n.inv(n.add(n.mulByNonresidue(n.add(n.mul(r,o),n.mul(s,a))),n.mul(e,i)));return Object.freeze({c0:n.mul(c,i),c1:n.mul(c,o),c2:n.mul(c,a)})}fromBytes(e){let{Fp2:s}=this;if(Re(e),e.length!==this.BYTES)throw new Error("fromBytes invalid length="+e.length);let r=s.BYTES;return this.create({c0:s.fromBytes(e.subarray(0,r)),c1:s.fromBytes(e.subarray(r,r*2)),c2:s.fromBytes(e.subarray(2*r))})}toBytes({c0:e,c1:s,c2:r}){let{Fp2:n}=this;return ct(n.toBytes(e),n.toBytes(s),n.toBytes(r))}cmov({c0:e,c1:s,c2:r},{c0:n,c1:i,c2:o},a){let{Fp2:c}=this;return this.create({c0:c.cmov(e,n,a),c1:c.cmov(s,i,a),c2:c.cmov(r,o,a)})}fromBigSix(e){let{Fp2:s}=this;if(!Array.isArray(e)||e.length!==6)throw new Error("invalid Fp6.fromBigSix");for(let n=0;n<6;n++)if(typeof e[n]!="bigint")throw new Error("invalid Fp6.fromBigSix");let r=e;return this.create({c0:s.fromBigTuple(r.slice(0,2)),c1:s.fromBigTuple(r.slice(2,4)),c2:s.fromBigTuple(r.slice(4,6))})}frobeniusMap(e,s){let{c0:r,c1:n,c2:i}=e;if(s%6===0)return Object.freeze({c0:r,c1:n,c2:i});let{Fp2:o}=this;return Object.freeze({c0:o.frobeniusMap(r,s),c1:o.mul(o.frobeniusMap(n,s),this.FROBENIUS_COEFFICIENTS_1[s%6]),c2:o.mul(o.frobeniusMap(i,s),this.FROBENIUS_COEFFICIENTS_2[s%6])})}mulByFp2({c0:e,c1:s,c2:r},n){let{Fp2:i}=this;return Object.freeze({c0:i.mul(e,n),c1:i.mul(s,n),c2:i.mul(r,n)})}mulByNonresidue({c0:e,c1:s,c2:r}){let{Fp2:n}=this;return Object.freeze({c0:n.mulByNonresidue(r),c1:e,c2:s})}mul1({c0:e,c1:s,c2:r},n){let{Fp2:i}=this;return Object.freeze({c0:i.mulByNonresidue(i.mul(r,n)),c1:i.mul(e,n),c2:i.mul(s,n)})}mul01({c0:e,c1:s,c2:r},n,i){let{Fp2:o}=this,a=o.mul(e,n),c=o.mul(s,i);return Object.freeze({c0:o.add(o.mulByNonresidue(o.sub(o.mul(o.add(s,r),i),c)),a),c1:o.sub(o.sub(o.mul(o.add(n,i),o.add(e,s)),a),c),c2:o.add(o.sub(o.mul(o.add(e,r),n),a),c)})}},ef=new WeakMap,sl=class{ORDER;BITS;BYTES;isLE;ZERO;ONE;Fp6;X_LEN;finalExponentiate;constructor(e,s){let{X_LEN:r,Fp12finalExponentiate:n}=s,{Fp2:i}=e,{Fp:o}=i;this.Fp6=e,this.ORDER=o.ORDER**lx,this.BITS=2*e.BITS,this.BYTES=2*e.BYTES,this.isLE=e.isLE,this.ZERO=this.create({c0:e.ZERO,c1:e.ZERO}),this.ONE=this.create({c0:e.ONE,c1:e.ZERO}),this.X_LEN=r,this.finalExponentiate=a=>{let c=({c0:l,c1:d})=>Object.freeze({c0:l,c1:d}),f=({c0:l,c1:d,c2:h})=>Object.freeze({c0:c(l),c1:c(d),c2:c(h)}),u=n(a);return Object.freeze({c0:f(u.c0),c1:f(u.c1)})},Object.freeze(this)}get FROBENIUS_COEFFICIENTS(){let e=Tp.get(this);if(e)return e;let{Fp2:s}=this.Fp6,{Fp:r}=s,n=Object.freeze(Sp(s,s.NONRESIDUE,r.ORDER,12,1,6)[0]);return Tp.set(this,n),n}create(e){let{Fp6:s}=this,r=s.create(e.c0),n=s.create(e.c1);return Object.freeze({c0:r,c1:n})}isValid(e){if(!wi(e))throw new TypeError("invalid field element: expected object, got "+typeof e);let{c0:s,c1:r}=e,{Fp6:n}=this;return n.isValid(s)&&n.isValid(r)}is0(e){if(!wi(e))return!1;let{c0:s,c1:r}=e,{Fp6:n}=this;return n.is0(s)&&n.is0(r)}isValidNot0(e){return!this.is0(e)&&this.isValid(e)}neg({c0:e,c1:s}){let{Fp6:r}=this;return Object.freeze({c0:r.neg(e),c1:r.neg(s)})}eql({c0:e,c1:s},{c0:r,c1:n}){let{Fp6:i}=this;return i.eql(e,r)&&i.eql(s,n)}sqrt(e){return rr()}inv({c0:e,c1:s}){let{Fp6:r}=this,n=r.inv(r.sub(r.sqr(e),r.mulByNonresidue(r.sqr(s))));return Object.freeze({c0:r.mul(e,n),c1:r.neg(r.mul(s,n))})}div(e,s){let{Fp6:r}=this,{Fp2:n}=r,{Fp:i}=n;return this.mul(e,typeof s=="bigint"?i.inv(i.create(s)):this.inv(s))}pow(e,s){return Xa(this,e,s)}invertBatch(e){return Ar(this,e,!0)}add({c0:e,c1:s},{c0:r,c1:n}){let{Fp6:i}=this;return Object.freeze({c0:i.add(e,r),c1:i.add(s,n)})}sub({c0:e,c1:s},{c0:r,c1:n}){let{Fp6:i}=this;return Object.freeze({c0:i.sub(e,r),c1:i.sub(s,n)})}mul({c0:e,c1:s},r){let{Fp6:n}=this;if(typeof r=="bigint")return Object.freeze({c0:n.mul(e,r),c1:n.mul(s,r)});let{c0:i,c1:o}=r,a=n.mul(e,i),c=n.mul(s,o);return Object.freeze({c0:n.add(a,n.mulByNonresidue(c)),c1:n.sub(n.mul(n.add(e,s),n.add(i,o)),n.add(a,c))})}sqr({c0:e,c1:s}){let{Fp6:r}=this,n=r.mul(e,s);return Object.freeze({c0:r.sub(r.sub(r.mul(r.add(r.mulByNonresidue(s),e),r.add(e,s)),n),r.mulByNonresidue(n)),c1:r.add(n,n)})}addN(e,s){return this.add(e,s)}subN(e,s){return this.sub(e,s)}mulN(e,s){return this.mul(e,s)}sqrN(e){return this.sqr(e)}fromBytes(e){let{Fp6:s}=this;if(Re(e),e.length!==this.BYTES)throw new Error("fromBytes invalid length="+e.length);return this.create({c0:s.fromBytes(e.subarray(0,s.BYTES)),c1:s.fromBytes(e.subarray(s.BYTES))})}toBytes({c0:e,c1:s}){let{Fp6:r}=this;return ct(r.toBytes(e),r.toBytes(s))}cmov({c0:e,c1:s},{c0:r,c1:n},i){let{Fp6:o}=this;return this.create({c0:o.cmov(e,r,i),c1:o.cmov(s,n,i)})}fromBigTwelve(e){let{Fp6:s}=this;if(!Array.isArray(e)||e.length!==12)throw new Error("invalid Fp12.fromBigTwelve");for(let n=0;n<12;n++)if(typeof e[n]!="bigint")throw new Error("invalid Fp12.fromBigTwelve");let r=e;return this.create({c0:s.fromBigSix(r.slice(0,6)),c1:s.fromBigSix(r.slice(6,12))})}frobeniusMap(e,s){let r=s%12;if(r===0)return Object.freeze({c0:e.c0,c1:e.c1});if(r===6)return this.conjugate(e);let{Fp6:n}=this,{Fp2:i}=n,{c0:o,c1:a,c2:c}=n.frobeniusMap(e.c1,s),f=this.FROBENIUS_COEFFICIENTS[r];return Object.freeze({c0:n.frobeniusMap(e.c0,s),c1:Object.freeze({c0:i.mul(o,f),c1:i.mul(a,f),c2:i.mul(c,f)})})}mulByFp2({c0:e,c1:s},r){let{Fp6:n}=this;return Object.freeze({c0:n.mulByFp2(e,r),c1:n.mulByFp2(s,r)})}conjugate({c0:e,c1:s}){return Object.freeze({c0:e,c1:this.Fp6.neg(s)})}_cyclotomicSquare({c0:e,c1:s}){let{Fp6:r}=this,{Fp2:n}=r,{c0:i,c1:o,c2:a}=e,{c0:c,c1:f,c2:u}=s,{first:l,second:d}=n.Fp4Square(i,f),{first:h,second:b}=n.Fp4Square(c,a),{first:g,second:y}=n.Fp4Square(o,u),w=n.mulByNonresidue(y);return Object.freeze({c0:Object.freeze({c0:n.add(n.mul(n.sub(l,i),Kt),l),c1:n.add(n.mul(n.sub(h,o),Kt),h),c2:n.add(n.mul(n.sub(g,a),Kt),g)}),c1:Object.freeze({c0:n.add(n.mul(n.add(w,c),Kt),w),c1:n.add(n.mul(n.add(d,f),Kt),d),c2:n.add(n.mul(n.add(b,u),Kt),b)})})}_cyclotomicExp(e,s){if(qo("cyclotomic exponent",s,Qu,Tn<<BigInt(this.X_LEN)),s===Qu)return this.ONE;let r=e;for(let n=xs(s)-2;n>=0;n--)r=this._cyclotomicSquare(r),zh(s,n)&&(r=this.mul(r,e));return r}},Tp=new WeakMap;function rf(t){if(ft(t,{ORDER:"bigint",X_LEN:"number",FP2_NONRESIDUE:"object",Fp2mulByB:"function",Fp12finalExponentiate:"function"},{NONRESIDUE:"bigint"}),Nt(t.X_LEN,"X_LEN"),t.X_LEN<1)throw new RangeError("invalid X_LEN");let e=t.FP2_NONRESIDUE;if(!Array.isArray(e)||e.length!==2)throw new Error("invalid FP2_NONRESIDUE");if(typeof e[0]!="bigint"||typeof e[1]!="bigint")throw new Error("invalid FP2_NONRESIDUE");let s=Os(t.ORDER),r=new el(s,t),n=new tl(r),i=new sl(n,t);return{Fp:s,Fp2:r,Fp6:n,Fp12:i}}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var cl=BigInt(0),Pp=BigInt(1),nf=BigInt(2),_o=BigInt(3),Ao=BigInt(4),Ei=BigInt("0xd201000000010000"),hx=xs(Ei),Aa={p:BigInt("0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaab"),n:BigInt("0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001"),h:BigInt("0x396c8c005555e1568c00aaab0000aaab"),a:cl,b:Ao,Gx:BigInt("0x17f1d3a73197d7942695638c4fa9ac0fc3688c4f9774b905a14e3a3f171bac586c55e83ff97a1aeffb3af00adb22c6bb"),Gy:BigInt("0x08b3f481e3aaa0f1a09e30ed741d8ae4fcf5e095d5d00af600db18cb2c04b3edd03cc744a2888ae40caa232946c5e7e1")},fl=Os(Aa.n,{modFromBytes:!0});function mx(t,e,{g2:s,g3:r,g4:n,g5:i}){return{c0:{c0:t,c1:n,c2:r},c1:{c0:s,c1:e,c2:i}}}function px({c0:t,c1:e}){return{g2:e.c0,g3:t.c2,g4:t.c1,g5:e.c2}}function gx({g2:t,g3:e,g4:s,g5:r}){let{first:n,second:i}=me.Fp4Square(s,r),{first:o,second:a}=me.Fp4Square(t,e),c=me.add(t,t),f=me.add(e,e),u=me.add(s,s),l=me.add(r,r);return{g2:me.add(me.mul(me.mulByNonresidue(i),_o),c),g3:me.sub(me.mul(n,_o),f),g4:me.sub(me.mul(o,_o),u),g5:me.add(me.mul(a,_o),l)}}function bx({g2:t,g3:e,g4:s,g5:r}){return me.is0(t)?{num:me.mul(me.mul(s,r),nf),den:e}:{num:me.add(me.sub(me.mul(me.sqr(s),_o),me.mul(e,nf)),me.mulByNonresidue(me.sqr(r))),den:me.mul(t,Ao)}}function yx(t,{g2:e,g3:s,g4:r,g5:n}){let i=me.mul(s,r),o=me.add(me.sub(me.mul(me.sub(me.sqr(t),i),nf),i),me.mul(e,n));return me.add(me.mulByNonresidue(o),me.ONE)}function xx(t,e){let s=[],r=px(t);for(let c of e){for(let f=0;f<c;f++)r=gx(r);s.push(r)}let n=s.map(({g2:c,g3:f})=>me.is0(c)&&me.is0(f)),i=s.map(bx),o=me.invertBatch(i.map(({den:c})=>c)),a=s.map((c,f)=>{if(n[f])return $e.ONE;let u=me.mul(i[f].num,o[f]);return mx(yx(u,c),u,c)});return{result:$e.mul($e.mul(a[0],a[1]),a[2]),last:a[2]}}function wx(t){let{result:e,last:s}=xx(t,[16,32,9]),r=e,n=s;for(let i=0;i<3;i++)n=$e._cyclotomicSquare(n);r=$e.mul(r,n);for(let i=0;i<2;i++)n=$e._cyclotomicSquare(n);return r=$e.mul(r,n),n=$e._cyclotomicSquare(n),$e.mul(r,n)}var{Fp:tt,Fp2:me,Fp6:Ex,Fp12:$e}=rf({ORDER:Aa.p,X_LEN:hx,FP2_NONRESIDUE:[Pp,Pp],Fp2mulByB:({c0:t,c1:e})=>{let s=tt.mul(t,Ao),r=tt.mul(e,Ao);return{c0:tt.sub(s,r),c1:tt.add(s,r)}},Fp12finalExponentiate:t=>{let e=b=>$e.conjugate(wx(b)),s=$e.div($e.frobeniusMap(t,6),t),r=$e.mul($e.frobeniusMap(s,2),s),n=e(r),i=$e.mul($e.conjugate($e._cyclotomicSquare(r)),n),o=e(i),a=e(o),c=$e.mul(e(a),$e._cyclotomicSquare(n)),f=e(c),u=$e.frobeniusMap($e.mul(n,a),2),l=$e.frobeniusMap($e.mul(o,r),3),d=$e.frobeniusMap($e.mul(c,$e.conjugate(r)),1),h=$e.mul($e.mul(f,$e.conjugate(i)),r);return $e.mul($e.mul($e.mul(u,l),d),h)}}),Cp,Mp=()=>Cp||(Cp=sf(tt,me,me.div(me.ONE,me.NONRESIDUE))),ol=(t,e)=>{let s=Mp().G2psi;return ol=s,s(t,e)},Hp=(t,e)=>{let s=Mp().G2psi2;return Hp=s,s(t,e)},rl=Object.freeze({DST:"BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_",encodeDST:"BLS_SIG_BLS12381G2_XMD:SHA-256_SSWU_RO_NUL_",p:tt.ORDER,m:2,k:128,expand:"xmd",hash:Mt}),$p={p:me.ORDER,n:Aa.n,h:BigInt("0x5d543a95414e7f1091d50792876a202cd91de4547085abaa68a205b2e5a7ddfa628f1cb4d9e82ef21537e293a6691ae1616ec6e786f0c70cf1c38e31c7238e5"),a:me.ZERO,b:me.fromBigTuple([Ao,Ao]),Gx:me.fromBigTuple([BigInt("0x024aa2b2f08f0a91260805272dc51051c6e47ad4fa403b02b4510b647ae3d1770bac0326a805bbefd48056c8c121bdb8"),BigInt("0x13e02b6052719f607dacd3a088274f65596bd0d09920b61ab5da61bbdc7f5049334cf11213945d57e5ac7d055d042b7e")]),Gy:me.fromBigTuple([BigInt("0x0ce5d527727d6e118cc9cdc6da2e351aadfd9baa8cbdd3a76d429a695160d12c923ac9cc3baca289e193548608b82801"),BigInt("0x0606c4a02ea734cc32acd2b02bc28b99cb3e287e85a763af267492ab572e99ab3f370d275cec1da1aaa9075ff05f79be")])},vp=(t,e)=>{for(let s of t)if(s!==cl)return!!(s*nf/e);return!1},Lp={encode({c0:t,c1:e}){let{BYTES:s}=tt;return ct(Xr(e,s),Xr(t,s))},decode(t){let{BYTES:e}=tt;return me.create({c0:al(t.subarray(e)),c1:al(t.subarray(0,e))})}},Op=tt;function al(t){return tt.fromBytes(t)}var Vp=(t,e,s,r,n,i)=>{let o=e,a=r,c=n,f=o.BYTES;return u=>({encode(l,d=!0){if(!d&&!u)throw new Error("invalid signature: expected compressed encoding");let h=l.is0(),{x:b,y:g}=l.toAffine(),y=d?a(b):ct(a(b),a(g)),w;return d&&!h&&(w=vp(i(g),Op.ORDER)),Ax(y,{compressed:d,infinity:h,sort:w})},decode(l){let d=u?Re(l,void 0,"point"):Re(l,f,"signature"),{compressed:h,infinity:b,sort:g,value:y}=_x(d);if(!u&&!h)throw new Error("invalid signature: expected compressed encoding");let w=h?f:2*f;if(y.length!==w)throw new Error(`invalid ${t} point: expected ${w} bytes`);if(b){for(let x of y)if(x)throw new Error(`invalid ${t} point: non-canonical zero`);return{x:o.ZERO,y:o.ZERO}}let _=c(h?y:y.subarray(0,f)),R;if(h){if(R=o.sqrt(o.add(o.pow(_,_o),s)),!R)throw new Error(`invalid ${t} point: compressed`);vp(i(R),Op.ORDER)!==g&&(R=o.neg(R))}else R=c(y.subarray(f));if(!h&&o.is0(_)&&o.is0(R))throw new Error(`invalid ${t} point: uncompressed`);return{x:_,y:R}}})};function zp({compressed:t,infinity:e,sort:s}){if(!t&&!e&&s||!t&&e&&s||t&&e&&s)throw new Error("invalid encoding flag")}function _x(t){t=zo(t);let e=t[0]&224,s=!!(e>>7&1),r=!!(e>>6&1),n=!!(e>>5&1);return zp({compressed:s,infinity:r,sort:n}),t[0]&=31,{compressed:s,infinity:r,sort:n,value:t}}function Ax(t,e){if(t[0]&224)throw new Error("setMask: non-empty mask");return zp({compressed:!!e.compressed,infinity:!!e.infinity,sort:!!e.sort}),e.compressed&&(t[0]|=128),e.infinity&&(t[0]|=64),e.sort&&(t[0]|=32),t}var Np=Vp("G1",tt,tt.create(Aa.b),t=>Xr(t,tt.BYTES),al,t=>[t]),of={point:Np(!0),sig:Np(!1)},nl=t=>(t.assertValidity(),of.sig.encode(t));function Rp(t){let s=St.G1.Point.fromAffine(of.sig.decode(t));return s.assertValidity(),s}var Gp=Vp("G2",me,$p.b,Lp.encode,Lp.decode,t=>[t.c1,t.c0]),af={point:Gp(!0),sig:Gp(!1)},il=t=>(t.assertValidity(),af.sig.encode(t));function Up(t){let s=St.G2.Point.fromAffine(af.sig.decode(t));return s.assertValidity(),s}var Ix={ShortSignature:{fromBytes(t){return Rp(Re(t))},fromHex(t){return Rp(Wn(t))},toBytes(t){return nl(t)},toRawBytes(t){return nl(t)},toHex(t){return Vi(nl(t))}},LongSignature:{fromBytes(t){return Up(Re(t))},fromHex(t){return Up(Wn(t))},toBytes(t){return il(t)},toRawBytes(t){return il(t)},toHex(t){return Vi(il(t))}}},Bx={Fp:tt,Fp2:me,Fp6:Ex,Fp12:$e,Fr:fl},kx=ir(Aa,{allowInfinityPoint:!0,Fn:fl,fromBytes:of.point.decode,toBytes:(t,e,s)=>of.point.encode(e,s),isTorsionFree:(t,e)=>{let s=BigInt("0x5f19672fdf76ce51ba69c6076a0f77eaddb3a93be6f89688de17d813620a00022e01fffffffefffe"),r=new t(tt.mul(e.X,s),e.Y,e.Z);return e.multiplyUnsafe(Ei).negate().multiplyUnsafe(Ei).equals(r)},clearCofactor:(t,e)=>e.multiplyUnsafe(Ei).add(e)}),Tx=ir($p,{Fp:me,allowInfinityPoint:!0,Fn:fl,fromBytes:af.point.decode,toBytes:(t,e,s)=>af.point.encode(e,s),isTorsionFree:(t,e)=>e.multiplyUnsafe(Ei).negate().equals(ol(t,e)),clearCofactor:(t,e)=>{let s=Ei,r=e.multiplyUnsafe(s).negate(),n=ol(t,e),i=e.double();return i=Hp(t,i),i=i.subtract(n),n=r.add(n),n=n.multiplyUnsafe(s).negate(),i=i.add(n),i=i.subtract(r),i.subtract(e)}}),Sx={mapToG1:Nx,mapToG2:Rx,hasherOpts:rl,hasherOptsG1:{...rl,m:1,DST:"BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_",encodeDST:"BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_"},hasherOptsG2:{...rl}},Px={ateLoopSize:Ei,xNegative:!0,twistType:"multiplicative",randomBytes:Jr},St=kp(Bx,kx,Tx,Px,Sx,Ix),Cx=Nd(me,[[["0x5c759507e8e333ebb5b7a9a47d7ed8532c52d39fd3a042a88b58423c50ae15d5c2638e343d9c71c6238aaaaaaaa97d6","0x5c759507e8e333ebb5b7a9a47d7ed8532c52d39fd3a042a88b58423c50ae15d5c2638e343d9c71c6238aaaaaaaa97d6"],["0x0","0x11560bf17baa99bc32126fced787c88f984f87adf7ae0c7f9a208c6b4f20a4181472aaa9cb8d555526a9ffffffffc71a"],["0x11560bf17baa99bc32126fced787c88f984f87adf7ae0c7f9a208c6b4f20a4181472aaa9cb8d555526a9ffffffffc71e","0x8ab05f8bdd54cde190937e76bc3e447cc27c3d6fbd7063fcd104635a790520c0a395554e5c6aaaa9354ffffffffe38d"],["0x171d6541fa38ccfaed6dea691f5fb614cb14b4e7f4e810aa22d6108f142b85757098e38d0f671c7188e2aaaaaaaa5ed1","0x0"]],[["0x0","0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaa63"],["0xc","0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaa9f"],["0x1","0x0"]],[["0x1530477c7ab4113b59a4c18b076d11930f7da5d4a07f649bf54439d87d27e500fc8c25ebf8c92f6812cfc71c71c6d706","0x1530477c7ab4113b59a4c18b076d11930f7da5d4a07f649bf54439d87d27e500fc8c25ebf8c92f6812cfc71c71c6d706"],["0x0","0x5c759507e8e333ebb5b7a9a47d7ed8532c52d39fd3a042a88b58423c50ae15d5c2638e343d9c71c6238aaaaaaaa97be"],["0x11560bf17baa99bc32126fced787c88f984f87adf7ae0c7f9a208c6b4f20a4181472aaa9cb8d555526a9ffffffffc71c","0x8ab05f8bdd54cde190937e76bc3e447cc27c3d6fbd7063fcd104635a790520c0a395554e5c6aaaa9354ffffffffe38f"],["0x124c9ad43b6cf79bfbf7043de3811ad0761b0f37a1e26286b0e977c69aa274524e79097a56dc4bd9e1b371c71c718b10","0x0"]],[["0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffa8fb","0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffa8fb"],["0x0","0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffa9d3"],["0x12","0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaa99"],["0x1","0x0"]]].map(t=>t.map(e=>me.fromBigTuple(e.map(BigInt))))),vx=Nd(tt,[["0x11a05f2b1e833340b809101dd99815856b303e88a2d7005ff2627b56cdb4e2c85610c2d5f2e62d6eaeac1662734649b7","0x17294ed3e943ab2f0588bab22147a81c7c17e75b2f6a8417f565e33c70d1e86b4838f2a6f318c356e834eef1b3cb83bb","0xd54005db97678ec1d1048c5d10a9a1bce032473295983e56878e501ec68e25c958c3e3d2a09729fe0179f9dac9edcb0","0x1778e7166fcc6db74e0609d307e55412d7f5e4656a8dbf25f1b33289f1b330835336e25ce3107193c5b388641d9b6861","0xe99726a3199f4436642b4b3e4118e5499db995a1257fb3f086eeb65982fac18985a286f301e77c451154ce9ac8895d9","0x1630c3250d7313ff01d1201bf7a74ab5db3cb17dd952799b9ed3ab9097e68f90a0870d2dcae73d19cd13c1c66f652983","0xd6ed6553fe44d296a3726c38ae652bfb11586264f0f8ce19008e218f9c86b2a8da25128c1052ecaddd7f225a139ed84","0x17b81e7701abdbe2e8743884d1117e53356de5ab275b4db1a682c62ef0f2753339b7c8f8c8f475af9ccb5618e3f0c88e","0x80d3cf1f9a78fc47b90b33563be990dc43b756ce79f5574a2c596c928c5d1de4fa295f296b74e956d71986a8497e317","0x169b1f8e1bcfa7c42e0c37515d138f22dd2ecb803a0c5c99676314baf4bb1b7fa3190b2edc0327797f241067be390c9e","0x10321da079ce07e272d8ec09d2565b0dfa7dccdde6787f96d50af36003b14866f69b771f8c285decca67df3f1605fb7b","0x6e08c248e260e70bd1e962381edee3d31d79d7e22c837bc23c0bf1bc24c6b68c24b1b80b64d391fa9c8ba2e8ba2d229"],["0x8ca8d548cff19ae18b2e62f4bd3fa6f01d5ef4ba35b48ba9c9588617fc8ac62b558d681be343df8993cf9fa40d21b1c","0x12561a5deb559c4348b4711298e536367041e8ca0cf0800c0126c2588c48bf5713daa8846cb026e9e5c8276ec82b3bff","0xb2962fe57a3225e8137e629bff2991f6f89416f5a718cd1fca64e00b11aceacd6a3d0967c94fedcfcc239ba5cb83e19","0x3425581a58ae2fec83aafef7c40eb545b08243f16b1655154cca8abc28d6fd04976d5243eecf5c4130de8938dc62cd8","0x13a8e162022914a80a6f1d5f43e7a07dffdfc759a12062bb8d6b44e833b306da9bd29ba81f35781d539d395b3532a21e","0xe7355f8e4e667b955390f7f0506c6e9395735e9ce9cad4d0a43bcef24b8982f7400d24bc4228f11c02df9a29f6304a5","0x772caacf16936190f3e0c63e0596721570f5799af53a1894e2e073062aede9cea73b3538f0de06cec2574496ee84a3a","0x14a7ac2a9d64a8b230b3f5b074cf01996e7f63c21bca68a81996e1cdf9822c580fa5b9489d11e2d311f7d99bbdcc5a5e","0xa10ecf6ada54f825e920b3dafc7a3cce07f8d1d7161366b74100da67f39883503826692abba43704776ec3a79a1d641","0x95fc13ab9e92ad4476d6e3eb3a56680f682b4ee96f7d03776df533978f31c1593174e4b4b7865002d6384d168ecdd0a","0x000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001"],["0x90d97c81ba24ee0259d1f094980dcfa11ad138e48a869522b52af6c956543d3cd0c7aee9b3ba3c2be9845719707bb33","0x134996a104ee5811d51036d776fb46831223e96c254f383d0f906343eb67ad34d6c56711962fa8bfe097e75a2e41c696","0xcc786baa966e66f4a384c86a3b49942552e2d658a31ce2c344be4b91400da7d26d521628b00523b8dfe240c72de1f6","0x1f86376e8981c217898751ad8746757d42aa7b90eeb791c09e4a3ec03251cf9de405aba9ec61deca6355c77b0e5f4cb","0x8cc03fdefe0ff135caf4fe2a21529c4195536fbe3ce50b879833fd221351adc2ee7f8dc099040a841b6daecf2e8fedb","0x16603fca40634b6a2211e11db8f0a6a074a7d0d4afadb7bd76505c3d3ad5544e203f6326c95a807299b23ab13633a5f0","0x4ab0b9bcfac1bbcb2c977d027796b3ce75bb8ca2be184cb5231413c4d634f3747a87ac2460f415ec961f8855fe9d6f2","0x987c8d5333ab86fde9926bd2ca6c674170a05bfe3bdd81ffd038da6c26c842642f64550fedfe935a15e4ca31870fb29","0x9fc4018bd96684be88c9e221e4da1bb8f3abd16679dc26c1e8b6e6a1f20cabe69d65201c78607a360370e577bdba587","0xe1bba7a1186bdb5223abde7ada14a23c42a0ca7915af6fe06985e7ed1e4d43b9b3f7055dd4eba6f2bafaaebca731c30","0x19713e47937cd1be0dfd0b8f1d43fb93cd2fcbcb6caf493fd1183e416389e61031bf3a5cce3fbafce813711ad011c132","0x18b46a908f36f6deb918c143fed2edcc523559b8aaf0c2462e6bfe7f911f643249d9cdf41b44d606ce07c8a4d0074d8e","0xb182cac101b9399d155096004f53f447aa7b12a3426b08ec02710e807b4633f06c851c1919211f20d4c04f00b971ef8","0x245a394ad1eca9b72fc00ae7be315dc757b3b080d4c158013e6632d3c40659cc6cf90ad1c232a6442d9d3f5db980133","0x5c129645e44cf1102a159f748c4a3fc5e673d81d7e86568d9ab0f5d396a7ce46ba1049b6579afb7866b1e715475224b","0x15e6be4e990f03ce4ea50b3b42df2eb5cb181d8f84965a3957add4fa95af01b2b665027efec01c7704b456be69c8b604"],["0x16112c4c3a9c98b252181140fad0eae9601a6de578980be6eec3232b5be72e7a07f3688ef60c206d01479253b03663c1","0x1962d75c2381201e1a0cbd6c43c348b885c84ff731c4d59ca4a10356f453e01f78a4260763529e3532f6102c2e49a03d","0x58df3306640da276faaae7d6e8eb15778c4855551ae7f310c35a5dd279cd2eca6757cd636f96f891e2538b53dbf67f2","0x16b7d288798e5395f20d23bf89edb4d1d115c5dbddbcd30e123da489e726af41727364f2c28297ada8d26d98445f5416","0xbe0e079545f43e4b00cc912f8228ddcc6d19c9f0f69bbb0542eda0fc9dec916a20b15dc0fd2ededda39142311a5001d","0x8d9e5297186db2d9fb266eaac783182b70152c65550d881c5ecd87b6f0f5a6449f38db9dfa9cce202c6477faaf9b7ac","0x166007c08a99db2fc3ba8734ace9824b5eecfdfa8d0cf8ef5dd365bc400a0051d5fa9c01a58b1fb93d1a1399126a775c","0x16a3ef08be3ea7ea03bcddfabba6ff6ee5a4375efa1f4fd7feb34fd206357132b920f5b00801dee460ee415a15812ed9","0x1866c8ed336c61231a1be54fd1d74cc4f9fb0ce4c6af5920abc5750c4bf39b4852cfe2f7bb9248836b233d9d55535d4a","0x167a55cda70a6e1cea820597d94a84903216f763e13d87bb5308592e7ea7d4fbc7385ea3d529b35e346ef48bb8913f55","0x4d2f259eea405bd48f010a01ad2911d9c6dd039bb61a6290e591b36e636a5c871a5c29f4f83060400f8b49cba8f6aa8","0xaccbb67481d033ff5852c1e48c50c477f94ff8aefce42d28c0f9a88cea7913516f968986f7ebbea9684b529e2561092","0xad6b9514c767fe3c3613144b45f1496543346d98adf02267d5ceef9a00d9b8693000763e3b90ac11e99b138573345cc","0x2660400eb2e4f3b628bdd0d53cd76f2bf565b94e72927c1cb748df27942480e420517bd8714cc80d1fadc1326ed06f7","0xe0fa1d816ddc03e6b24255e0d7819c171c40f65e273b853324efcd6356caa205ca2f570f13497804415473a1d634b8f","0x000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001"]].map(t=>t.map(e=>BigInt(e)))),Dp,Fp,Lx=()=>Dp||(Dp=Gd(tt,{A:tt.create(BigInt("0x144698a3b8e9433d693a02c96d4982b0ea985383ee66a8d8e8981aefd881ac98936f8da0e0f97f5cf428082d584c1d")),B:tt.create(BigInt("0x12e2908d11688030018b12e8753eee3b2016c1f0f24f4070a0b9c14fcef35ef55a23215a316ceaa5d1cc48e98e172be0")),Z:tt.create(BigInt(11))})),Ox=()=>Fp||(Fp=Gd(me,{A:me.create({c0:tt.create(cl),c1:tt.create(BigInt(240))}),B:me.create({c0:tt.create(BigInt(1012)),c1:tt.create(BigInt(1012))}),Z:me.create({c0:tt.create(BigInt(-2)),c1:tt.create(BigInt(-1))})}));function Nx(t){let{x:e,y:s}=Lx()(tt.create(t[0]));return vx(e,s)}function Rx(t){let{x:e,y:s}=Ox()(me.create({c0:t[0],c1:t[1]}));return Cx(e,s)}var df=St.G1.Point.ZERO,uf=St.G2.Point.ZERO;function ll(t,e){if(G(t)>=Ea)throw new E(E.errorMessages.BLS_12_381_FP_NOT_IN_FIELD);if(G(e)>=Ea)throw new E(E.errorMessages.BLS_12_381_FP_NOT_IN_FIELD);let s=ge(t.subarray(16),e.subarray(16));return St.fields.Fp2.fromBytes(s)}function cf(t,e=!0){if(Y(t,ju)===!0)return df;let s=G(t.subarray(16,Ds/2)),r=G(t.subarray(80,Ds)),n=St.G1.Point.fromAffine({x:s,y:r});try{n.assertValidity()}catch(i){if(e||i.message!=="bad point: not in prime-order subgroup")throw new E(E.errorMessages.BLS_12_381_POINT_NOT_ON_CURVE)}return n}function dl(t){let e=Q(ce(t.x),64),s=Q(ce(t.y),64);return ge(e,s)}function ff(t,e=!0){if(Y(t,Wu)===!0)return uf;let s=t.subarray(0,64),r=t.subarray(64,js/2),n=t.subarray(128,192),i=t.subarray(192,js),o=ll(s,r),a=ll(n,i),c=St.G2.Point.fromAffine({x:o,y:a});try{c.assertValidity()}catch(f){if(e||f.message!=="bad point: not in prime-order subgroup")throw new E(E.errorMessages.BLS_12_381_POINT_NOT_ON_CURVE)}return c}function ul(t){let e=Q(ce(t.x.c0),64),s=Q(ce(t.x.c1),64),r=Q(ce(t.y.c0),64),n=Q(ce(t.y.c1),64);return ge(e,s,r,n)}function qp(t){let e=St.fields.Fr.fromBytes(t);return e>=St.fields.Fr.ORDER?St.fields.Fr.create(e%St.fields.Fr.ORDER):St.fields.Fr.create(e)}function Gx(t){if(G(t)>=Ea)throw new E(E.errorMessages.BLS_12_381_FP_NOT_IN_FIELD);return St.fields.Fp.fromBytes(t.slice(16))}var _i=class{addG1(e){let s=cf(e.subarray(0,Ds),!1),r=cf(e.subarray(Ds,Ds*2),!1),n=s.add(r);return dl(n.toAffine())}addG2(e){let s=ff(e.subarray(0,js),!1),r=ff(e.subarray(js,js*2),!1),n=s.add(r);return ul(n.toAffine())}mapFPtoG1(e){let s=Gx(e.subarray(0,64)),r=St.G1.mapToCurve(s).toAffine();return dl(r)}mapFP2toG2(e){let s=ll(e.subarray(0,64),e.subarray(64,128)),r=St.G2.mapToCurve([s.c0,s.c1]).toAffine();return ul(r)}msmG1(e){let r=e.length/160,n=df;for(let i=0;i<r;i++){let o=160*i,a=cf(e.subarray(o,o+Ds)),c=qp(e.subarray(o+Ds,o+160)),f;c===m?f=df:f=a.multiplyUnsafe(c),n=n.add(f)}return dl(n.toAffine())}msmG2(e){let r=e.length/288,n=uf;for(let i=0;i<r;i++){let o=288*i,a=ff(e.subarray(o,o+js)),c=qp(e.subarray(o+js,o+288)),f;c===m?f=uf:f=a.multiplyUnsafe(c),n=n.add(f)}return ul(n.toAffine())}pairingCheck(e){let r=[];for(let o=0;o<e.length/384;o++){let a=384*o,c=cf(e.subarray(a,a+Ds)),f=a+Ds,u=ff(e.subarray(f,f+js));r.push({g1:c,g2:u})}let n=r.filter(o=>o.g1.equals(df)===!1&&o.g2.equals(uf)===!1),i=St.pairingBatch(n,!0);return St.fields.Fp12.eql(i,St.fields.Fp12.ONE)?Zu:Yu}};var Ux=new Uint8Array(16),lf=(t,e,s)=>{let r=s[s.length-1][1],n;return t<=s.length?t===0?n=0:n=s[t-1][1]:n=r,BigInt(t)*e*BigInt(n)/BigInt(1e3)},ps=(t,e,s,r=0)=>{for(let n in e){let i=t.data.subarray(e[n][0]+r,e[n][1]+r);if(Y(i,Ux)!==!0)return t._debug!==void 0&&t._debug(`${s} failed: Point not on curve`),!1}return!0};async function hl(t){let e=Ge("0b"),s=t._EVM._bls,r=t.common.param("bls12381G1AddGas");if(!De(t,r,e))return Ie(t.gasLimit);if(!Bn(t,256,e))return Se(new E(E.errorMessages.BLS_12_381_INVALID_INPUT_LENGTH),t.gasLimit);if(!ps(t,[[0,16],[64,80],[128,144],[192,208]],e))return Se(new E(E.errorMessages.BLS_12_381_POINT_NOT_ON_CURVE),t.gasLimit);let i;try{i=s.addG1(t.data)}catch(o){let a=o instanceof E?o:new E(E.errorMessages.REVERT);return t._debug!==void 0&&t._debug(`${e} failed: ${o instanceof Error?o.message:void 0}`),Se(a,t.gasLimit)}return t._debug!==void 0&&t._debug(`${e} return value=${I(i)}`),{executionGasUsed:r,returnValue:i}}async function ml(t){let e=Ge("0d"),s=t._EVM._bls,r=t.data;if(r.length===0)return t._debug!==void 0&&t._debug(`${e} failed: Empty input`),Se(new E(E.errorMessages.BLS_12_381_INPUT_EMPTY),t.gasLimit);let n=Math.floor(r.length/160),i=t.common.param("bls12381G1MulGas"),o=lf(n,i,_p);if(!De(t,o,e))return Ie(t.gasLimit);if(!kn(t,160,e))return Se(new E(E.errorMessages.BLS_12_381_INVALID_INPUT_LENGTH),t.gasLimit);let a=[[0,16],[64,80]];for(let f=0;f<n;f++){let u=160*f;if(!ps(t,a,e,u))return Se(new E(E.errorMessages.BLS_12_381_POINT_NOT_ON_CURVE),t.gasLimit)}let c;try{c=s.msmG1(t.data)}catch(f){let u=f instanceof E?f:new E(E.errorMessages.REVERT);return t._debug!==void 0&&t._debug(`${e} failed: ${f instanceof Error?f.message:void 0}`),Se(u,t.gasLimit)}return t._debug!==void 0&&t._debug(`${e} return value=${I(c)}`),{executionGasUsed:o,returnValue:c}}async function pl(t){let e=Ge("0e"),s=t._EVM._bls,r=t.common.param("bls12381G2AddGas");if(!De(t,r,e))return Ie(t.gasLimit);if(!Bn(t,512,e))return Se(new E(E.errorMessages.BLS_12_381_INVALID_INPUT_LENGTH),t.gasLimit);if(!ps(t,[[0,16],[64,80],[128,144],[192,208],[256,272],[320,336],[384,400],[448,464]],e))return Se(new E(E.errorMessages.BLS_12_381_POINT_NOT_ON_CURVE),t.gasLimit);let i;try{i=s.addG2(t.data)}catch(o){let a=o instanceof E?o:new E(E.errorMessages.REVERT);return Se(a,t.gasLimit)}return t._debug!==void 0&&t._debug(`${e} return value=${I(i)}`),{executionGasUsed:r,returnValue:i}}async function gl(t){let e=Ge("10"),s=t._EVM._bls;if(t.data.length===0)return t._debug!==void 0&&t._debug(`${e} failed: Empty input`),Se(new E(E.errorMessages.BLS_12_381_INPUT_EMPTY),t.gasLimit);let r=Math.floor(t.data.length/288),n=t.common.param("bls12381G2MulGas"),i=lf(r,n,Ap);if(!De(t,i,e))return Ie(t.gasLimit);if(!kn(t,288,e))return Se(new E(E.errorMessages.BLS_12_381_INVALID_INPUT_LENGTH),t.gasLimit);let o=[[0,16],[64,80],[128,144],[192,208]];for(let c=0;c<r;c++){let f=288*c;if(!ps(t,o,e,f))return Se(new E(E.errorMessages.BLS_12_381_POINT_NOT_ON_CURVE),t.gasLimit)}let a;try{a=s.msmG2(t.data)}catch(c){let f=c instanceof E?c:new E(E.errorMessages.REVERT);return t._debug!==void 0&&t._debug(`${e} failed: ${c instanceof Error?c.message:void 0}`),Se(f,t.gasLimit)}return t._debug!==void 0&&t._debug(`${e} return value=${I(a)}`),{executionGasUsed:i,returnValue:a}}async function bl(t){let e=Ge("11"),s=t._EVM._bls,r=t.common.param("bls12381PairingBaseGas");if(t.data.length===0)return t._debug!==void 0&&t._debug(`${e} failed: Empty input`),Se(new E(E.errorMessages.BLS_12_381_INPUT_EMPTY),t.gasLimit);let n=t.common.param("bls12381PairingPerPairGas");if(!kn(t,384,e))return Se(new E(E.errorMessages.BLS_12_381_INVALID_INPUT_LENGTH),t.gasLimit);let i=r+n*BigInt(Math.floor(t.data.length/384));if(!De(t,i,e))return Ie(t.gasLimit);let o=[[0,16],[64,80],[128,144],[192,208],[256,272],[320,336]];for(let c=0;c<t.data.length/384;c++){let f=384*c;if(!ps(t,o,e,f))return Se(new E(E.errorMessages.BLS_12_381_POINT_NOT_ON_CURVE),t.gasLimit)}let a;try{a=s.pairingCheck(t.data)}catch(c){let f=c instanceof E?c:new E(E.errorMessages.REVERT);return t._debug!==void 0&&t._debug(`${e} failed: ${c instanceof Error?c.message:void 0}`),Se(f,t.gasLimit)}return t._debug!==void 0&&t._debug(`${e} return value=${I(a)}`),{executionGasUsed:i,returnValue:a}}function yl(t){let e=Ge("01"),s=t.common.customCrypto.ecrecover??on,r=t.common.param("ecRecoverGas");if(!De(t,r,e))return Ie(t.gasLimit);let n=ut(t.data,128,{allowTruncate:!0}),i=n.subarray(0,32),o=n.subarray(32,64),a=G(o);if(a!==Yi&&a!==V0)return t._debug!==void 0&&t._debug(`${e} failed: v neither 27 nor 28`),{executionGasUsed:r,returnValue:new Uint8Array};let c=n.subarray(64,96),f=n.subarray(96,128),u;try{t._debug!==void 0&&t._debug(`${e}: PK recovery with msgHash=${I(i)} v=${I(o)} r=${I(c)}s=${I(f)}}`),u=s(i,G(o),c,f)}catch{return t._debug!==void 0&&t._debug(`${e} failed: PK recovery failed`),{executionGasUsed:r,returnValue:new Uint8Array(0)}}let l=Q(ri(u),32);return t._debug!==void 0&&t._debug(`${e} return address=${I(l)}`),{executionGasUsed:r,returnValue:l}}function xl(t){let e=Ge("02"),s=t.data,r=t.common.customCrypto.sha256??Mt,n=t.common.param("sha256Gas");if(n+=t.common.param("sha256WordGas")*BigInt(Math.ceil(s.length/32)),!De(t,n,e))return Ie(t.gasLimit);let i=r(s);return t._debug!==void 0&&t._debug(`${e} return hash=${I(i)}`),{executionGasUsed:n,returnValue:i}}var wl=new Int32Array(new ArrayBuffer(64)),jp=new Int32Array(32),Wp=new Int32Array(new ArrayBuffer(20)),Yp=Int32Array.from([1732584193,4023233417,2562383102,271733878,3285377520]);function Dx(t,e,s){t[e]=s,t[e+1]=s>>>8,t[e+2]=s>>>16,t[e+3]=s>>>24}function El(t,e){let s=t[0],r=s,n=t[1],i=n,o=t[2],a=o,c=t[3],f=c,u=t[4],l=u,d,h;d=(s+e[0]|0)+(n^(o^c))|0,h=(d<<11|d>>>21)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[5]|0)+(i^(a|~f))|0,h=(d<<8|d>>>24)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[1]|0)+(n^(o^c))|0,h=(d<<14|d>>>18)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[14]|0)+(i^(a|~f))|0,h=(d<<9|d>>>23)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[2]|0)+(n^(o^c))|0,h=(d<<15|d>>>17)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[7]|0)+(i^(a|~f))|0,h=(d<<9|d>>>23)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[3]|0)+(n^(o^c))|0,h=(d<<12|d>>>20)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[0]|0)+(i^(a|~f))|0,h=(d<<11|d>>>21)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[4]|0)+(n^(o^c))|0,h=(d<<5|d>>>27)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[9]|0)+(i^(a|~f))|0,h=(d<<13|d>>>19)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[5]|0)+(n^(o^c))|0,h=(d<<8|d>>>24)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[2]|0)+(i^(a|~f))|0,h=(d<<15|d>>>17)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[6]|0)+(n^(o^c))|0,h=(d<<7|d>>>25)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[11]|0)+(i^(a|~f))|0,h=(d<<15|d>>>17)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[7]|0)+(n^(o^c))|0,h=(d<<9|d>>>23)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[4]|0)+(i^(a|~f))|0,h=(d<<5|d>>>27)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[8]|0)+(n^(o^c))|0,h=(d<<11|d>>>21)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[13]|0)+(i^(a|~f))|0,h=(d<<7|d>>>25)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[9]|0)+(n^(o^c))|0,h=(d<<13|d>>>19)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[6]|0)+(i^(a|~f))|0,h=(d<<7|d>>>25)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[10]|0)+(n^(o^c))|0,h=(d<<14|d>>>18)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[15]|0)+(i^(a|~f))|0,h=(d<<8|d>>>24)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[11]|0)+(n^(o^c))|0,h=(d<<15|d>>>17)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[8]|0)+(i^(a|~f))|0,h=(d<<11|d>>>21)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[12]|0)+(n^(o^c))|0,h=(d<<6|d>>>26)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[1]|0)+(i^(a|~f))|0,h=(d<<14|d>>>18)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[13]|0)+(n^(o^c))|0,h=(d<<7|d>>>25)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[10]|0)+(i^(a|~f))|0,h=(d<<14|d>>>18)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[14]|0)+(n^(o^c))|0,h=(d<<9|d>>>23)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[3]|0)+(i^(a|~f))|0,h=(d<<12|d>>>20)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=(s+e[15]|0)+(n^(o^c))|0,h=(d<<8|d>>>24)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1352829926|0)+e[12]|0)+(i^(a|~f))|0,h=(d<<6|d>>>26)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[7]|0)+(c^n&(o^c))|0,h=(d<<7|d>>>25)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[6]|0)+(i&f|a&~f)|0,h=(d<<9|d>>>23)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[4]|0)+(c^n&(o^c))|0,h=(d<<6|d>>>26)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[11]|0)+(i&f|a&~f)|0,h=(d<<13|d>>>19)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[13]|0)+(c^n&(o^c))|0,h=(d<<8|d>>>24)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[3]|0)+(i&f|a&~f)|0,h=(d<<15|d>>>17)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[1]|0)+(c^n&(o^c))|0,h=(d<<13|d>>>19)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[7]|0)+(i&f|a&~f)|0,h=(d<<7|d>>>25)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[10]|0)+(c^n&(o^c))|0,h=(d<<11|d>>>21)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[0]|0)+(i&f|a&~f)|0,h=(d<<12|d>>>20)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[6]|0)+(c^n&(o^c))|0,h=(d<<9|d>>>23)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[13]|0)+(i&f|a&~f)|0,h=(d<<8|d>>>24)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[15]|0)+(c^n&(o^c))|0,h=(d<<7|d>>>25)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[5]|0)+(i&f|a&~f)|0,h=(d<<9|d>>>23)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[3]|0)+(c^n&(o^c))|0,h=(d<<15|d>>>17)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[10]|0)+(i&f|a&~f)|0,h=(d<<11|d>>>21)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[12]|0)+(c^n&(o^c))|0,h=(d<<7|d>>>25)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[14]|0)+(i&f|a&~f)|0,h=(d<<7|d>>>25)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[0]|0)+(c^n&(o^c))|0,h=(d<<12|d>>>20)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[15]|0)+(i&f|a&~f)|0,h=(d<<7|d>>>25)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[9]|0)+(c^n&(o^c))|0,h=(d<<15|d>>>17)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[8]|0)+(i&f|a&~f)|0,h=(d<<12|d>>>20)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[5]|0)+(c^n&(o^c))|0,h=(d<<9|d>>>23)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[12]|0)+(i&f|a&~f)|0,h=(d<<7|d>>>25)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[2]|0)+(c^n&(o^c))|0,h=(d<<11|d>>>21)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[4]|0)+(i&f|a&~f)|0,h=(d<<6|d>>>26)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[14]|0)+(c^n&(o^c))|0,h=(d<<7|d>>>25)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[9]|0)+(i&f|a&~f)|0,h=(d<<15|d>>>17)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[11]|0)+(c^n&(o^c))|0,h=(d<<13|d>>>19)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[1]|0)+(i&f|a&~f)|0,h=(d<<13|d>>>19)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1518500249|0)+e[8]|0)+(c^n&(o^c))|0,h=(d<<12|d>>>20)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1548603684|0)+e[2]|0)+(i&f|a&~f)|0,h=(d<<11|d>>>21)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[3]|0)+((n|~o)^c)|0,h=(d<<11|d>>>21)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[15]|0)+((i|~a)^f)|0,h=(d<<9|d>>>23)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[10]|0)+((n|~o)^c)|0,h=(d<<13|d>>>19)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[5]|0)+((i|~a)^f)|0,h=(d<<7|d>>>25)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[14]|0)+((n|~o)^c)|0,h=(d<<6|d>>>26)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[1]|0)+((i|~a)^f)|0,h=(d<<15|d>>>17)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[4]|0)+((n|~o)^c)|0,h=(d<<7|d>>>25)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[3]|0)+((i|~a)^f)|0,h=(d<<11|d>>>21)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[9]|0)+((n|~o)^c)|0,h=(d<<14|d>>>18)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[7]|0)+((i|~a)^f)|0,h=(d<<8|d>>>24)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[15]|0)+((n|~o)^c)|0,h=(d<<9|d>>>23)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[14]|0)+((i|~a)^f)|0,h=(d<<6|d>>>26)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[8]|0)+((n|~o)^c)|0,h=(d<<13|d>>>19)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[6]|0)+((i|~a)^f)|0,h=(d<<6|d>>>26)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[1]|0)+((n|~o)^c)|0,h=(d<<15|d>>>17)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[9]|0)+((i|~a)^f)|0,h=(d<<14|d>>>18)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[2]|0)+((n|~o)^c)|0,h=(d<<14|d>>>18)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[11]|0)+((i|~a)^f)|0,h=(d<<12|d>>>20)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[7]|0)+((n|~o)^c)|0,h=(d<<8|d>>>24)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[8]|0)+((i|~a)^f)|0,h=(d<<13|d>>>19)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[0]|0)+((n|~o)^c)|0,h=(d<<13|d>>>19)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[12]|0)+((i|~a)^f)|0,h=(d<<5|d>>>27)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[6]|0)+((n|~o)^c)|0,h=(d<<6|d>>>26)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[2]|0)+((i|~a)^f)|0,h=(d<<14|d>>>18)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[13]|0)+((n|~o)^c)|0,h=(d<<5|d>>>27)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[10]|0)+((i|~a)^f)|0,h=(d<<13|d>>>19)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[11]|0)+((n|~o)^c)|0,h=(d<<12|d>>>20)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[0]|0)+((i|~a)^f)|0,h=(d<<13|d>>>19)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[5]|0)+((n|~o)^c)|0,h=(d<<7|d>>>25)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[4]|0)+((i|~a)^f)|0,h=(d<<7|d>>>25)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+1859775393|0)+e[12]|0)+((n|~o)^c)|0,h=(d<<5|d>>>27)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+1836072691|0)+e[13]|0)+((i|~a)^f)|0,h=(d<<5|d>>>27)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[1]|0)+(n&c|o&~c)|0,h=(d<<11|d>>>21)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[8]|0)+(f^i&(a^f))|0,h=(d<<15|d>>>17)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[9]|0)+(n&c|o&~c)|0,h=(d<<12|d>>>20)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[6]|0)+(f^i&(a^f))|0,h=(d<<5|d>>>27)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[11]|0)+(n&c|o&~c)|0,h=(d<<14|d>>>18)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[4]|0)+(f^i&(a^f))|0,h=(d<<8|d>>>24)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[10]|0)+(n&c|o&~c)|0,h=(d<<15|d>>>17)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[1]|0)+(f^i&(a^f))|0,h=(d<<11|d>>>21)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[0]|0)+(n&c|o&~c)|0,h=(d<<14|d>>>18)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[3]|0)+(f^i&(a^f))|0,h=(d<<14|d>>>18)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[8]|0)+(n&c|o&~c)|0,h=(d<<15|d>>>17)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[11]|0)+(f^i&(a^f))|0,h=(d<<14|d>>>18)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[12]|0)+(n&c|o&~c)|0,h=(d<<9|d>>>23)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[15]|0)+(f^i&(a^f))|0,h=(d<<6|d>>>26)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[4]|0)+(n&c|o&~c)|0,h=(d<<8|d>>>24)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[0]|0)+(f^i&(a^f))|0,h=(d<<14|d>>>18)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[13]|0)+(n&c|o&~c)|0,h=(d<<9|d>>>23)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[5]|0)+(f^i&(a^f))|0,h=(d<<6|d>>>26)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[3]|0)+(n&c|o&~c)|0,h=(d<<14|d>>>18)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[12]|0)+(f^i&(a^f))|0,h=(d<<9|d>>>23)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[7]|0)+(n&c|o&~c)|0,h=(d<<5|d>>>27)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[2]|0)+(f^i&(a^f))|0,h=(d<<12|d>>>20)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[15]|0)+(n&c|o&~c)|0,h=(d<<6|d>>>26)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[13]|0)+(f^i&(a^f))|0,h=(d<<9|d>>>23)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[14]|0)+(n&c|o&~c)|0,h=(d<<8|d>>>24)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[9]|0)+(f^i&(a^f))|0,h=(d<<12|d>>>20)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[5]|0)+(n&c|o&~c)|0,h=(d<<6|d>>>26)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[7]|0)+(f^i&(a^f))|0,h=(d<<5|d>>>27)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[6]|0)+(n&c|o&~c)|0,h=(d<<5|d>>>27)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[10]|0)+(f^i&(a^f))|0,h=(d<<15|d>>>17)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1894007588|0)+e[2]|0)+(n&c|o&~c)|0,h=(d<<12|d>>>20)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=((r+2053994217|0)+e[14]|0)+(f^i&(a^f))|0,h=(d<<8|d>>>24)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[4]|0)+(n^(o|~c))|0,h=(d<<9|d>>>23)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[12]|0)+(i^(a^f))|0,h=(d<<8|d>>>24)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[0]|0)+(n^(o|~c))|0,h=(d<<15|d>>>17)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[15]|0)+(i^(a^f))|0,h=(d<<5|d>>>27)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[5]|0)+(n^(o|~c))|0,h=(d<<5|d>>>27)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[10]|0)+(i^(a^f))|0,h=(d<<12|d>>>20)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[9]|0)+(n^(o|~c))|0,h=(d<<11|d>>>21)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[4]|0)+(i^(a^f))|0,h=(d<<9|d>>>23)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[7]|0)+(n^(o|~c))|0,h=(d<<6|d>>>26)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[1]|0)+(i^(a^f))|0,h=(d<<12|d>>>20)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[12]|0)+(n^(o|~c))|0,h=(d<<8|d>>>24)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[5]|0)+(i^(a^f))|0,h=(d<<5|d>>>27)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[2]|0)+(n^(o|~c))|0,h=(d<<13|d>>>19)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[8]|0)+(i^(a^f))|0,h=(d<<14|d>>>18)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[10]|0)+(n^(o|~c))|0,h=(d<<12|d>>>20)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[7]|0)+(i^(a^f))|0,h=(d<<6|d>>>26)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[14]|0)+(n^(o|~c))|0,h=(d<<5|d>>>27)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[6]|0)+(i^(a^f))|0,h=(d<<8|d>>>24)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[1]|0)+(n^(o|~c))|0,h=(d<<12|d>>>20)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[2]|0)+(i^(a^f))|0,h=(d<<13|d>>>19)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[3]|0)+(n^(o|~c))|0,h=(d<<13|d>>>19)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[13]|0)+(i^(a^f))|0,h=(d<<6|d>>>26)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[8]|0)+(n^(o|~c))|0,h=(d<<14|d>>>18)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[14]|0)+(i^(a^f))|0,h=(d<<5|d>>>27)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[11]|0)+(n^(o|~c))|0,h=(d<<11|d>>>21)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[0]|0)+(i^(a^f))|0,h=(d<<15|d>>>17)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[6]|0)+(n^(o|~c))|0,h=(d<<8|d>>>24)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[3]|0)+(i^(a^f))|0,h=(d<<13|d>>>19)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[15]|0)+(n^(o|~c))|0,h=(d<<5|d>>>27)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[9]|0)+(i^(a^f))|0,h=(d<<11|d>>>21)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,d=((s+-1454113458|0)+e[13]|0)+(n^(o|~c))|0,h=(d<<6|d>>>26)+u|0,s=u,u=c,c=o<<10|o>>>22,o=n,n=h,d=(r+e[11]|0)+(i^(a^f))|0,h=(d<<11|d>>>21)+l|0,r=l,l=f,f=a<<10|a>>>22,a=i,i=h,h=(t[1]+o|0)+f|0,t[1]=(t[2]+c|0)+l|0,t[2]=(t[3]+u|0)+r|0,t[3]=(t[4]+s|0)+i|0,t[4]=(t[0]+n|0)+a|0,t[0]=h}function Fx(t,e,s,r){let n=0;for(;n+4<=e;n+=4)s[n>>>2]=t[n]|t[n+1]<<8|t[n+2]<<16|t[n+3]<<24;let i=0,o=0;for(;n<e;n++,o+=8)i|=t[n]<<o;s[n>>>2]=i|128<<o;let a=e>55;if(s[a?30:14]=e*8,r.set(Yp),El(r,s),a){for(let f=0;f<16;f++)s[f]=s[f+16];El(r,s)}let c=new Uint8Array(20);for(let f=0;f<5;f++)Dx(c,4*f,r[f]);return c}function Mx(t,e){try{return Fx(t,e,jp,Wp)}finally{let s=e>55?32:16;for(let r=0;r<s;r++)jp[r]=0;for(let r=0;r<5;r++)Wp[r]=0}}var _l=class extends $i{S=Yp.slice();constructor(){super(64,20,8,!0)}get(){return this.S}_cloneInto(e){return(e||=new this.constructor).S.set(this.S),this._cloneIntoMeta(e)}process(e,s){for(let r=0;r<16;r++,s+=4)wl[r]=e.getInt32(s,!0);El(this.S,wl)}roundClean(){for(let e=0;e<16;e++)wl[e]=0}destroy(){this.destroyed=!0,this.buffer.fill(0);for(let e=0;e<5;e++)this.S[e]=0}},Hx=Hi(()=>new _l);function $x(t){return Mi(t,119,Mx)}var Al=$x(Hx);function Il(t){let e=Ge("03"),s=t.data,r=t.common.param("ripemd160Gas");if(r+=t.common.param("ripemd160WordGas")*BigInt(Math.ceil(s.length/32)),!De(t,r,e))return Ie(t.gasLimit);let n=Q(Al(s),32);return t._debug!==void 0&&t._debug(`${e} return hash=${I(n)}`),{executionGasUsed:r,returnValue:Q(Al(s),32)}}function Bl(t){let e=Ge("04"),s=t.data,r=t.common.param("identityGas");return r+=t.common.param("identityWordGas")*BigInt(Math.ceil(s.length/32)),De(t,r,e)?(t._debug!==void 0&&t._debug(`${e} return data=${Xt(t.data)}`),{executionGasUsed:r,returnValue:Uint8Array.from(s)}):Ie(t.gasLimit)}var Vx=BigInt(4),kl=BigInt(16),zx=BigInt(480),Zp=BigInt(200),Jp=BigInt(500),Xp=BigInt(1024),qx=BigInt(3072),Kx=BigInt(199680),jx=BigInt(2147483647),Wx=BigInt(Number.MAX_SAFE_INTEGER);function Yx(t){let e,s;return t<=sn?t**lt:t<=Xp?(e=t**lt/Vx,s=t*Jo,e+s-qx):(e=t**lt/kl,s=t*zx,e+s-Kx)}function Zx(t,e){let s;try{let u=G(t.subarray(0,32));s=96+Number(u)}catch{s=Number.MAX_SAFE_INTEGER-32}let r=G(t.subarray(32,64)),n=t.subarray(s,s+32);n=ut(n,32);let i=G(n),o=0;r<nt&&(o=32-Number(r)),i=i>>Vs*BigInt(Math.max(o,0));let a=-1;for(;i>m;)a=a+1,i=i>>le;let c=r-nt;c<m&&(c=m);let f=c*(e.common.isActivatedEIP(7883)===!0?kl:Vs);return a>0&&(f+=BigInt(a)),f}function Jx(t,e,s){if(e===m)return le%s;let r=le;for(;e>m;)e&le&&(r=r*t%s),t=t*t%s,e>>=le;return r}function Tl(t){let e=Ge("05"),s=t.data.length<96?ut(t.data,96):t.data,r=Zx(s,t);r<le&&(r=le);let n=G(s.subarray(0,32)),i=G(s.subarray(32,64)),o=G(s.subarray(64,96)),a=n;a<o&&(a=o);let c=t.common.param("modexpGquaddivisorGas"),f,u=Jo,l=u+n,d=l,h=d+i,b=h,g=b+o;if(t.common.isActivatedEIP(2565)){let P=(a+Wi)/Vs;t.common.isActivatedEIP(7883)?(f=r*(a>nt?lt*P*P:kl),f<Jp&&(f=Jp)):(f=r*P*P/c,f<Zp&&(f=Zp))}else f=r*Yx(a)/c;if(!De(t,f,e))return Ie(t.gasLimit);let y=t.common.isActivatedEIP(7823)?Xp:jx;if(t._debug!==void 0){let P=BigInt(96)+n+i+o,H=BigInt(t.data.length),T=`${e} length values: maxSize(b/e/m)=${y} bLen=${n} eLen=${i} mLen=${o} 96+b+e+m=${P} `;T+=`data=${H} lengthMatch=${P===H}`,t._debug(T)}if(!t.common.isActivatedEIP(7823)&&n===m&&o===m)return{executionGasUsed:f,returnValue:new Uint8Array};if(n>y||i>y||o>y)return t._debug!==void 0&&t._debug(`${e} failed: one or more input values too large`),Ie(t.gasLimit);if(g>Wx)return t._debug!==void 0&&t._debug(`${e} failed: total input too large`),Ie(t.gasLimit);let w=G(ut(s.subarray(Number(u),Number(l)),Number(n))),_=G(ut(s.subarray(Number(d),Number(h)),Number(i))),R=G(ut(s.subarray(Number(b),Number(g)),Number(o)));t._debug!==void 0&&t._debug(`${e} input: B=${w} E=${_} M=${R}`);let x;R===m?x=new Uint8Array:(x=Jx(w,_,R),x===m?x=new Uint8Array:x=ce(x));let S=Q(x,Number(o));return t._debug!==void 0&&t._debug(`${e} return value=${I(S)}`),{executionGasUsed:f,returnValue:S}}function Sl(t){let e=Ge("06"),s=t.common.param("bn254AddGas");if(!De(t,s,e))return Ie(t.gasLimit);let r=ut(t.data.subarray(0,128),128),n;try{n=t._EVM._bn254.add(r)}catch(i){let o=i instanceof E?i:new E(E.errorMessages.REVERT);return t._debug!==void 0&&t._debug(`${e} failed: ${i instanceof Error?i.message:void 0}`),Se(o,t.gasLimit)}return n.length!==64?(t._debug!==void 0&&t._debug(`${e} failed: OOG`),Ie(t.gasLimit)):(t._debug!==void 0&&t._debug(`${e} return value=${I(n)}`),{executionGasUsed:s,returnValue:n})}function Pl(t){let e=Ge("07"),s=t.common.param("bn254MulGas");if(!De(t,s,e))return Ie(t.gasLimit);let r=ut(t.data.subarray(0,128),128),n;try{n=t._EVM._bn254.mul(r)}catch(i){let o=i instanceof E?i:new E(E.errorMessages.REVERT);return t._debug!==void 0&&t._debug(`${e} failed: ${i instanceof Error?i.message:void 0}`),Se(o,t.gasLimit)}return n.length!==64?(t._debug!==void 0&&t._debug(`${e} failed: OOG`),Ie(t.gasLimit)):(t._debug!==void 0&&t._debug(`${e} return value=${I(n)}`),{executionGasUsed:s,returnValue:n})}function Cl(t){let e=Ge("08");if(!kn(t,192,e))return Se(new E(E.errorMessages.INVALID_INPUT_LENGTH),t.gasLimit);let s=BigInt(Math.floor(t.data.length/192)),r=t.common.param("bn254PairingGas")+s*t.common.param("bn254PairingWordGas");if(!De(t,r,e))return Ie(t.gasLimit);let n;try{n=t._EVM._bn254.pairing(t.data)}catch(i){let o=i instanceof E?i:new E(E.errorMessages.REVERT);return t._debug!==void 0&&t._debug(`${e} failed: ${i instanceof Error?i.message:void 0}`),Se(o,t.gasLimit)}return n.length!==32?(t._debug!==void 0&&t._debug(`${e} failed: OOG`),Ie(t.gasLimit)):(t._debug!==void 0&&t._debug(`${e} return value=${I(n)}`),{executionGasUsed:r,returnValue:n})}function hf(t,e,s){let r=t[e]+t[s],n=t[e+1]+t[s+1];r>=4294967296&&n++,t[e]=r,t[e+1]=n}function Qp(t,e,s,r){let n=t[e]+s;s<0&&(n+=4294967296);let i=t[e+1]+r;n>=4294967296&&i++,t[e]=n,t[e+1]=i}function Sn(t,e,s,r,n,i,o,a){let c=e[o],f=e[o+1],u=e[a],l=e[a+1];hf(t,s,r),Qp(t,s,c,f);let d=t[i]^t[s],h=t[i+1]^t[s+1];t[i]=h,t[i+1]=d,hf(t,n,i),d=t[r]^t[n],h=t[r+1]^t[n+1],t[r]=d>>>24^h<<8,t[r+1]=h>>>24^d<<8,hf(t,s,r),Qp(t,s,u,l),d=t[i]^t[s],h=t[i+1]^t[s+1],t[i]=d>>>16^h<<16,t[i+1]=h>>>16^d<<16,hf(t,n,i),d=t[r]^t[n],h=t[r+1]^t[n+1],t[r]=h>>>31^d<<1,t[r+1]=d>>>31^h<<1}var Xx=new Uint32Array([4089235720,1779033703,2227873595,3144134277,4271175723,1013904242,1595750129,2773480762,2917565137,1359893119,725511199,2600822924,4215389547,528734635,327033209,1541459225]),Qx=[0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,14,10,4,8,9,15,13,6,1,12,0,2,11,7,5,3,11,8,12,0,5,2,15,13,10,14,3,6,7,1,9,4,7,9,3,1,13,12,11,14,2,6,5,10,4,0,15,8,9,0,5,7,2,4,10,15,14,1,11,12,6,8,3,13,2,12,6,10,0,11,8,3,4,13,7,5,15,14,1,9,12,5,1,15,14,13,4,10,0,7,6,3,9,2,8,11,13,11,7,14,12,1,3,9,5,0,15,4,8,6,2,10,6,15,14,9,11,3,0,8,12,2,13,7,1,4,10,5,10,2,8,4,7,6,1,5,15,11,9,14,3,12,13,0,0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,14,10,4,8,9,15,13,6,1,12,0,2,11,7,5,3],jt=new Uint8Array(Qx.map(function(t){return t*2}));function ew(t,e,s,r,n){let i=new Uint32Array(32),o=0;for(o=0;o<16;o++)i[o]=t[o],i[o+16]=Xx[o];for(i[24]=i[24]^s[0],i[25]=i[25]^s[1],i[26]=i[26]^s[2],i[27]=i[27]^s[3],r&&(i[28]=~i[28],i[29]=~i[29]),o=0;o<n;o++){let a=o%10*16;Sn(i,e,0,8,16,24,jt[a+0],jt[a+1]),Sn(i,e,2,10,18,26,jt[a+2],jt[a+3]),Sn(i,e,4,12,20,28,jt[a+4],jt[a+5]),Sn(i,e,6,14,22,30,jt[a+6],jt[a+7]),Sn(i,e,0,10,20,30,jt[a+8],jt[a+9]),Sn(i,e,2,12,22,24,jt[a+10],jt[a+11]),Sn(i,e,4,14,16,26,jt[a+12],jt[a+13]),Sn(i,e,6,8,18,28,jt[a+14],jt[a+15])}for(o=0;o<16;o++)t[o]=t[o]^i[o]^i[o+16]}function vl(t){let e=Ge("09"),s=t.data;if(s.length!==213)return t._debug!==void 0&&t._debug(`${e} failed: OUT_OF_RANGE dataLength=${s.length}`),{returnValue:new Uint8Array(0),executionGasUsed:t.gasLimit,exceptionError:new E(E.errorMessages.OUT_OF_RANGE)};let r=s.subarray(212,213)[0];if(r!==1&&r!==0)return t._debug!==void 0&&t._debug(`${e} failed: OUT_OF_RANGE lastByte=${r}`),{returnValue:new Uint8Array(0),executionGasUsed:t.gasLimit,exceptionError:new E(E.errorMessages.OUT_OF_RANGE)};let n=new DataView(s.buffer,s.byteOffset).getUint32(0),i=new DataView(s.buffer,s.byteOffset+4,64),o=new DataView(s.buffer,s.byteOffset+68,128),a=new DataView(s.buffer,s.byteOffset+196,16),c=r===1,f=t.common.param("blake2RoundGas");if(f*=BigInt(n),!De(t,f,e))return Ie(t.gasLimit);let u=new Uint32Array(16);for(let g=0;g<16;g++)u[g]=i.getUint32(g*4,!0);let l=new Uint32Array(32);for(let g=0;g<32;g++)l[g]=o.getUint32(g*4,!0);let d=new Uint32Array(4);for(let g=0;g<4;g++)d[g]=a.getUint32(g*4,!0);ew(u,l,d,c,n);let h=new Uint8Array(64),b=new DataView(h.buffer);for(let g=0;g<16;g++)b.setUint32(g*4,u[g],!0);return t._debug!==void 0&&t._debug(`${e} return hash=${I(h)}`),{executionGasUsed:f,returnValue:h}}async function Ll(t){let e=Ge("12"),s=t._EVM._bls,r=t.common.param("bls12381MapG1Gas");if(!De(t,r,e))return Ie(t.gasLimit);if(!Bn(t,64,e))return Se(new E(E.errorMessages.BLS_12_381_INVALID_INPUT_LENGTH),t.gasLimit);if(!ps(t,[[0,16]],e))return Se(new E(E.errorMessages.BLS_12_381_POINT_NOT_ON_CURVE),t.gasLimit);let i;try{i=s.mapFPtoG1(t.data)}catch(o){let a=o instanceof E?o:new E(E.errorMessages.REVERT);return t._debug!==void 0&&t._debug(`${e} failed: ${o instanceof Error?o.message:void 0}`),Se(a,t.gasLimit)}return t._debug!==void 0&&t._debug(`${e} return value=${I(i)}`),{executionGasUsed:r,returnValue:i}}async function Ol(t){let e=Ge("13"),s=t._EVM._bls,r=t.common.param("bls12381MapG2Gas");if(!De(t,r,e))return Ie(t.gasLimit);if(!Bn(t,128,e))return Se(new E(E.errorMessages.BLS_12_381_INVALID_INPUT_LENGTH),t.gasLimit);if(!ps(t,[[0,16],[64,80]],e))return Se(new E(E.errorMessages.BLS_12_381_POINT_NOT_ON_CURVE),t.gasLimit);let i;try{i=s.mapFP2toG2(t.data)}catch(o){let a=o instanceof E?o:new E(E.errorMessages.REVERT);return t._debug!==void 0&&t._debug(`${e} failed: ${o instanceof Error?o.message:void 0}`),Se(a,t.gasLimit)}return t._debug!==void 0&&t._debug(`${e} return value=${I(i)}`),{executionGasUsed:r,returnValue:i}}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var tw={p:BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff"),n:BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"),h:BigInt(1),a:BigInt("0xffffffff00000001000000000000000000000000fffffffffffffffffffffffc"),b:BigInt("0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b"),Gx:BigInt("0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"),Gy:BigInt("0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5")};var sw=ir(tw),mf=nc(sw,Mt);var rw=BigInt(6900),nw=new Uint8Array(32).fill(0).map((t,e)=>e===31?1:0),eg=BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"),pf=BigInt("0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff"),iw=BigInt("0xffffffff00000001000000000000000000000000fffffffffffffffffffffffc"),ow=BigInt("0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b");function Nl(t){let e=Ge("100"),s=rw;if(!De(t,s,e))return Ie(t.gasLimit);let r=t.data;if(r.length!==160)return t._debug!==void 0&&t._debug(`${e} failed: invalid input length ${r.length}, expected 160`),{executionGasUsed:s,returnValue:new Uint8Array};let n=r.subarray(0,32),i=r.subarray(32,64),o=r.subarray(64,96),a=r.subarray(96,128),c=r.subarray(128,160),f=G(i),u=G(o),l=G(a),d=G(c);if(!(f>BigInt(0)&&f<eg&&u>BigInt(0)&&u<eg))return t._debug!==void 0&&t._debug(`${e} failed: signature component out of bounds: r=${I(i)}, s=${I(o)}`),{executionGasUsed:s,returnValue:new Uint8Array};if(!(l>=BigInt(0)&&l<pf&&d>=BigInt(0)&&d<pf))return t._debug!==void 0&&t._debug(`${e} failed: public key component out of bounds: qx=${I(a)}, qy=${I(c)}`),{executionGasUsed:s,returnValue:new Uint8Array};let h=d*d%pf,b=(l*l*l+iw*l+ow)%pf;if(h!==b)return t._debug!==void 0&&t._debug(`${e} failed: point not on curve`),{executionGasUsed:s,returnValue:new Uint8Array};if(l===BigInt(0)&&d===BigInt(0))return t._debug!==void 0&&t._debug(`${e} failed: public key is point at infinity`),{executionGasUsed:s,returnValue:new Uint8Array};try{let g=mf.Point.fromAffine({x:l,y:d}),y=Q(i,32),w=Q(o,32),_=new Uint8Array(64);_.set(y,0),_.set(w,32);let R=mf.Signature.fromBytes(_).toBytes();return mf.verify(R,n,g.toBytes(!1),{lowS:!1,prehash:!1})?(t._debug!==void 0&&t._debug(`${e} succeeded: signature verification passed`),{executionGasUsed:s,returnValue:nw}):(t._debug!==void 0&&t._debug(`${e} failed: signature verification failed`),{executionGasUsed:s,returnValue:new Uint8Array})}catch(g){return t._debug!==void 0&&t._debug(`${e} failed: verification error: ${g}`),{executionGasUsed:s,returnValue:new Uint8Array}}}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var aw=BigInt(0),Rl=BigInt(1),sg=BigInt(2),cw=BigInt(3),rg=BigInt(6),Ul=BigInt("4965661367192848881"),fw=xs(Ul),dw=rg*Ul**sg,gf={p:BigInt("0x30644e72e131a029b85045b68181585d97816a916871ca8d3c208c16d87cfd47"),n:BigInt("0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001"),h:Rl,a:aw,b:cw,Gx:Rl,Gy:BigInt(2)},bf=Os(gf.n),ng={c0:BigInt("19485874751759354771024239261021720505790618469301721065564631296452457478373"),c1:BigInt("266929791119991161246907387137283842545076965332900288569378510910307636690")},Be,uw=t=>{let e=(b,g)=>{for(let y=0;y<g;y++)b=Be._cyclotomicSquare(b);return b},s=Be._cyclotomicSquare(t),r=Be._cyclotomicSquare(s),n=Be._cyclotomicSquare(r),i=Be._cyclotomicSquare(n),o=Be.mul(i,t),a=Be.mul(o,s),c=Be.mul(a,t),f=Be.mul(n,o),u=Be._cyclotomicSquare(o),l=Be.mul(a,c),d=Be.mul(s,l),h=e(u,6);return h=Be.mul(Be.mul(h,r),f),h=Be.mul(e(h,7),f),h=e(h,8),h=Be.mul(Be.mul(h,d),s),h=Be.mul(e(h,6),o),h=Be.mul(e(h,8),d),h=Be.mul(e(h,6),d),h=Be.mul(e(h,10),l),h=Be.mul(Be.mul(e(h,6),d),n),h},Dl=(()=>{let t=rf({ORDER:gf.p,X_LEN:fw,FP2_NONRESIDUE:[BigInt(9),Rl],Fp2mulByB:e=>xr.mul(e,ng),Fp12finalExponentiate:e=>{let s=l=>Be.conjugate(uw(l)),r=Be.mul(Be.conjugate(e),Be.inv(e)),n=Be.mul(Be.frobeniusMap(r,2),r),i=Be._cyclotomicSquare(s(n)),o=Be.mul(Be._cyclotomicSquare(i),i),a=s(o),c=s(Be._cyclotomicSquare(a)),f=Be.mul(Be.mul(Be.conjugate(c),a),Be.conjugate(o)),u=Be.mul(f,i);return Be.mul(Be.frobeniusMap(Be.mul(Be.conjugate(n),u),3),Be.mul(Be.frobeniusMap(f,2),Be.mul(Be.frobeniusMap(u,1),Be.mul(Be.mul(f,a),n))))}});return Be=t.Fp12,t})(),Fl=Dl.Fp,xr=Dl.Fp2,tg,ig=()=>tg||(tg=sf(Fl,xr,xr.NONRESIDUE)),Gl=(t,e)=>{let s=ig().psi;return Gl=s,s(t,e)},og=(t,e)=>{let s=ig().G2psi;return og=s,s(t,e)},lw=(t,e,s,r,n,i)=>{let o=Gl(r,n);({Rx:t,Ry:e,Rz:s}=i(t,e,s,o[0],o[1]));let a=Gl(o[0],o[1]);i(t,e,s,a[0],xr.neg(a[1]))},hw={p:xr.ORDER,n:gf.n,h:BigInt("0x30644e72e131a029b85045b68181585e06ceecda572a2489345f2299c0f9fa8d"),a:xr.ZERO,b:ng,Gx:xr.fromBigTuple([BigInt("10857046999023057135944570762232829481370756359578518086990519993285655852781"),BigInt("11559732032986387107991004021392285783925812861821192530917403151452391805634")]),Gy:xr.fromBigTuple([BigInt("8495653923123431417604973247489272438418190587263600148770280649306958101930"),BigInt("4082367875863433681332203403145435568316851327593401208105741076214120093531")])},mw={Fp:Fl,Fp2:xr,Fp6:Dl.Fp6,Fp12:Be,Fr:bf},pw=ir(gf,{Fp:Fl,Fn:bf,allowInfinityPoint:!0}),gw=ir(hw,{Fp:xr,Fn:bf,allowInfinityPoint:!0,isTorsionFree:(t,e)=>e.multiplyUnsafe(dw).equals(og(t,e))}),bw={ateLoopSize:Ul*rg+sg,r:bf.ORDER,xNegative:!1,twistType:"divisive",postPrecompute:lw},rs=Xu(mw,pw,gw,bw);var fg=new Uint8Array(64),yw=new Uint8Array(128),Pn=64,Ws=32,xw=128,ww=new Uint8Array(32),Ew=ge(new Uint8Array(31),se("0x01"));function yf(t){if(Y(t,fg)===!0)return rs.G1.Point.ZERO;let e=G(t.subarray(0,Ws)),s=G(t.subarray(Ws,Pn)),r=rs.G1.Point.fromAffine({x:e,y:s});return r.assertValidity(),r}function ag(t){let e=Q(ce(t.x),Ws),s=Q(ce(t.y),Ws);return ge(e,s)}function cg(t,e){if(G(t)>=rs.fields.Fp2.ORDER)throw new E(E.errorMessages.BN254_FP_NOT_IN_FIELD);if(G(e)>=rs.fields.Fp2.ORDER)throw new E(E.errorMessages.BN254_FP_NOT_IN_FIELD);let s=ge(t,e);return rs.fields.Fp2.fromBytes(s)}function _w(t){if(Y(t,yw)===!0)return rs.G2.Point.ZERO;let e=t.subarray(0,Ws),s=t.subarray(Ws,Ws*2),r=Ws*2,n=t.subarray(r,r+Ws),i=t.subarray(r+Ws,r+Ws*2);for(let f of[s,e,i,n]){let u=G(f);if(rs.fields.Fp.create(u)!==u)throw new E(E.errorMessages.BN254_FP_NOT_IN_FIELD)}let o=cg(s,e),a=cg(i,n),c=rs.G2.Point.fromAffine({x:o,y:a});return c.assertValidity(),c}var Ai=class{add(e){let s=yf(e.slice(0,Pn)),r=yf(e.slice(Pn,Pn*2));return ag(s.add(r).toAffine())}mul(e){let s=yf(e.slice(0,Pn)),r=rs.fields.Fr.create(G(e.slice(Pn,96)));return r===m?fg:ag(s.multiply(r).toAffine())}pairing(e){let r=[];for(let i=0;i<e.length/192;i++){let o=192*i,a=yf(e.subarray(o,o+Pn)),c=o+Pn,f=_w(e.subarray(c,c+xw));a===rs.G1.Point.ZERO||f===rs.G2.Point.ZERO||r.push({g1:a,g2:f})}let n=rs.pairingBatch(r);return rs.fields.Fp12.eql(n,rs.fields.Fp12.ONE)===!0?Ew:ww}};var At={EIP:"eip",Hardfork:"hardfork"},He="00000000000000000000000000000000000000",Aw=He+"03",ug=[{address:He+"01",check:{type:At.Hardfork,param:v.Chainstart},precompile:yl,name:"ECRECOVER (0x01)"},{address:He+"02",check:{type:At.Hardfork,param:v.Chainstart},precompile:xl,name:"SHA256 (0x02)"},{address:He+"03",check:{type:At.Hardfork,param:v.Chainstart},precompile:Il,name:"RIPEMD160 (0x03)"},{address:He+"04",check:{type:At.Hardfork,param:v.Chainstart},precompile:Bl,name:"IDENTITY (0x04)"},{address:He+"05",check:{type:At.Hardfork,param:v.Byzantium},precompile:Tl,name:"MODEXP (0x05)"},{address:He+"06",check:{type:At.Hardfork,param:v.Byzantium},precompile:Sl,name:"BN254_ADD (0x06)"},{address:He+"07",check:{type:At.Hardfork,param:v.Byzantium},precompile:Pl,name:"BN254_MUL (0x07)"},{address:He+"08",check:{type:At.Hardfork,param:v.Byzantium},precompile:Cl,name:"BN254_PAIRING (0x08)"},{address:He+"09",check:{type:At.Hardfork,param:v.Istanbul},precompile:vl,name:"BLAKE2f (0x09)"},{address:He+"0a",check:{type:At.EIP,param:4844},precompile:Ku,name:"KZG_POINT_EVALUATION (0x0a)"},{address:He+"0b",check:{type:At.EIP,param:2537},precompile:hl,name:"BLS12_G1ADD (0x0b)"},{address:He+"0c",check:{type:At.EIP,param:2537},precompile:ml,name:"BLS12_G1MSM (0x0c)"},{address:He+"0d",check:{type:At.EIP,param:2537},precompile:pl,name:"BLS12_G2ADD (0x0d)"},{address:He+"0e",check:{type:At.EIP,param:2537},precompile:gl,name:"BLS12_G2MSM (0x0e)"},{address:He+"0f",check:{type:At.EIP,param:2537},precompile:bl,name:"BLS12_PAIRING (0x0f)"},{address:He+"10",check:{type:At.EIP,param:2537},precompile:Ll,name:"BLS12_MAP_FP_TO_G1 (0x10)"},{address:He+"11",check:{type:At.EIP,param:2537},precompile:Ol,name:"BLS12_MAP_FP_TO_G2 (0x11)"},{address:"0000000000000000000000000000000000000100",check:{type:At.EIP,param:7951},precompile:Nl,name:"P256VERIFY (0x100)"}],Kv={[He+"01"]:yl,[He+"02"]:xl,[Aw]:Il,[He+"04"]:Bl,[He+"05"]:Tl,[He+"06"]:Sl,[He+"07"]:Pl,[He+"08"]:Cl,[He+"09"]:vl,[He+"0a"]:Ku,[He+"0b"]:hl,[He+"0c"]:ml,[He+"0d"]:pl,[He+"0e"]:gl,[He+"0f"]:bl,[He+"10"]:Ll,[He+"11"]:Ol,"0000000000000000000000000000000000000100":Nl};function Iw(t){return typeof t=="string"?t.slice(2).padStart(40,"0").toLowerCase():Ae(t.bytes)}function Io(t,e){let s=new Map;if(e)for(let r of e)s.set(Iw(r.address),"function"in r?r.function:void 0);for(let r of ug){if(s.has(r.address))continue;(r.check.type===At.Hardfork&&t.gteHardfork(r.check.param)||r.check.type===At.EIP&&t.isActivatedEIP(r.check.param))&&s.set(r.address,r.precompile)}return s}function Ge(t){t.length<40&&(t=t.padStart(40,"0"));for(let e of ug)if(e.address===t)return e.name;return""}var xf=class{constructor(){this._storage=new Map,this._changeJournal=[],this._indices=[0]}get(e,s){let r=this._storage.get(e.toString());if(!r)return new Uint8Array(32);let n=r.get(I(s));return n||new Uint8Array(32)}put(e,s,r){if(s.length!==32)throw p("Transient storage key must be 32 bytes long");if(r.length>32)throw p("Transient storage value cannot be longer than 32 bytes");let n=e.toString();this._storage.has(n)||this._storage.set(n,new Map);let i=this._storage.get(n),o=I(s),a=i.get(o)??new Uint8Array(32);this._changeJournal.push({addr:n,key:o,prevValue:a}),i.set(o,r)}commit(){if(this._indices.length===0)throw p("Nothing to commit");this._indices.pop()}checkpoint(){this._indices.push(this._changeJournal.length)}revert(){let e=this._indices.pop();if(typeof e>"u")throw p("Nothing to revert");for(let s=this._changeJournal.length-1;s>=e;s--){let{key:r,prevValue:n,addr:i}=this._changeJournal[s];this._storage.get(i).set(r,n)}this._changeJournal.splice(e,this._changeJournal.length-e)}toJSON(){let e={};for(let[s,r]of this._storage.entries()){e[s]={};for(let[n,i]of r.entries())e[s][n]=I(i)}return e}clear(){this._storage=new Map,this._changeJournal=[]}};var Ve=(0,wf.default)("evm:evm"),wr=(0,wf.default)("evm:gas"),Bw=(0,wf.default)("evm:precompiles");function Ie(t){return{returnValue:new Uint8Array(0),executionGasUsed:t,exceptionError:new E(E.errorMessages.OUT_OF_GAS)}}function kw(t){return{returnValue:new Uint8Array(0),executionGasUsed:t,exceptionError:new E(E.errorMessages.CODESTORE_OUT_OF_GAS)}}function lg(t){return{returnValue:new Uint8Array(0),executionGasUsed:t,exceptionError:new E(E.errorMessages.INVALID_BYTECODE_RESULT)}}function Tw(t){return{returnValue:new Uint8Array(0),executionGasUsed:t,exceptionError:new E(E.errorMessages.CODESIZE_EXCEEDS_MAXIMUM)}}function Se(t,e){return{returnValue:new Uint8Array(0),executionGasUsed:e,exceptionError:t}}function Ml(){return{header:{number:m,coinbase:Gt(),timestamp:m,difficulty:m,prevRandao:new Uint8Array(32),gasLimit:m,baseFeePerGas:void 0,slotNumber:m,getBlobGasPrice:()=>{}}}}var Bo=class t{get precompiles(){return this._precompiles}get opcodes(){return this._opcodes}constructor(e){if(this.stateGasReservoir=m,this.executionStateGasUsed=m,this.eip7928CallPostTargetOog=!1,this.eip2780PrepOog=!1,this.createTxTargetAlive=!1,this._stateGasSnapshots=[],this.createdAccountStateGas=new Map,this.createdAccountIntrinsicStateGas=new Map,this.DEBUG=!1,this.common=e.common,this.blockchain=e.blockchain,this.stateManager=e.stateManager,this.common.isActivatedEIP(7864)){let r=["checkChunkWitnessPresent"];for(let n of r)if(!(n in this.stateManager))throw p(`State manager used must implement ${n} if Binary Trees (EIP-7864) is activated`)}this.common.isActivatedEIP(7928)&&(this.blockLevelAccessList=e.blockLevelAccessList??Qo()),this.events=new dn.default,this._optsCached=e;let s=[1153,1559,2537,2565,2718,2780,2929,2930,2935,3198,3529,3540,3541,3554,3607,3651,3670,3675,3855,3860,4200,4345,4399,4750,4788,4844,4895,5133,5450,5656,6110,6206,6780,7002,7069,7251,7480,7516,7594,7620,7623,7685,7691,7692,7698,7702,7708,7709,7778,7823,7825,7843,7864,7883,7918,7928,7934,7939,7951,7954,7976,7981,8024,8037];for(let r of this.common.eips())if(!s.includes(r))throw p(`EIP-${r} is not supported by the EVM`);if(!t.supportedHardforks.includes(this.common.hardfork()))throw p(`Hardfork ${this.common.hardfork()} not set as supported in supportedHardforks`);this.common.updateParams(e.params??wp),this.allowUnlimitedContractSize=e.allowUnlimitedContractSize??!1,this.allowUnlimitedInitCodeSize=e.allowUnlimitedInitCodeSize??!1,this._customOpcodes=e.customOpcodes,this._customPrecompiles=e.customPrecompiles,this.journal=new Xc(this.stateManager,this.common),this.transientStorage=new xf,this.common.events.on("hardforkChanged",()=>{this.getActiveOpcodes(),this._precompiles=Io(this.common,this._customPrecompiles)}),this.getActiveOpcodes(),this._precompiles=Io(this.common,this._customPrecompiles),this.common.isActivatedEIP(2537)&&(this._bls=e.bls??new _i,this._bls.init?.()),this._bn254=e.bn254,this._emit=async(r,n)=>{let i=this.events.listeners(r);for(let o of i)o.length===2?await new Promise(a=>{o(n,a)}):o(n)},this.performanceLogger=new Qc,this.DEBUG=us("ethjs")}getActiveOpcodes(){let e=Vu(this.common,this._customOpcodes);return this._opcodes=e.opcodes,this._dynamicGasHandlers=e.dynamicGasHandlers,this._handlers=e.handlers,this._opcodeMap=e.opcodeMap,e.opcodes}chargeFrameStateGas(e,s){if(e===m)return{remaining:s,spilled:m};let r=m;if(this.stateGasReservoir>=e)this.stateGasReservoir-=e;else if(this.stateGasReservoir+s>=e)r=e-this.stateGasReservoir,this.stateGasReservoir=m,s-=r;else return;return this.executionStateGasUsed+=e,{remaining:s,spilled:r}}async _executeCall(e){let s=e.gasLimit,r=e.caller;if(this.common.isActivatedEIP(7864)){if(e.accessWitness===void 0)throw p("accessWitness is required for EIP-7864");let d=e.value!==m;if(e.depth===0){let b=e.accessWitness.readAccountHeader(r);wr(`originAccessGas=${b} waived off for origin at depth=0`);let g=e.accessWitness.readAccountCodeHash(e.to);d?g+=e.accessWitness.writeAccountBasicData(e.to):g+=e.accessWitness.readAccountBasicData(e.to),wr(`destAccessGas=${g} waived off for target at depth=0`)}let h=e.accessWitness.readAccountBasicData(e.to);if(d&&(h+=e.accessWitness.writeAccountBasicData(e.to)),s-=h,s<m)return this.DEBUG&&wr(`callAccessGas charged(${h}) caused OOG (-> ${s})`),e.accessWitness.revert(),{execResult:Ie(e.gasLimit)};this.DEBUG&&wr(`callAccessGas used (${h} gas (-> ${s}))`),e.accessWitness.commit()}let n=m;if(e.depth===0&&this.common.isActivatedEIP(2780)&&!e.delegatecall){if(e.value>m){let d=await this.stateManager.getAccount(e.to);if(d===void 0||d.isEmpty()){let h=this.common.param("stateBytesPerNewAccount")*qt(this.common),b=this.chargeFrameStateGas(h,s);if(b===void 0)return this.eip2780PrepOog=!0,{execResult:Ie(e.gasLimit)};s=b.remaining,n+=b.spilled}}if(this.common.isActivatedEIP(7702)){let d=await this.stateManager.getCode(e.to);if(Y(d.slice(0,3),wa)){this.common.isActivatedEIP(7928)&&this.blockLevelAccessList.addAddress(e.to.toString());let h=d.slice(3,23),g=this.journal.isWarmedAddress(h)?this.common.param("warmstoragereadGas"):this.common.param("coldaccountaccessGas");if(s<g)return this.eip2780PrepOog=!0,{execResult:Ie(e.gasLimit)};s-=g}}}let i=await this.stateManager.getAccount(r);i||(i=new Ne);let o;if(!e.delegatecall)try{await this._reduceSenderBalance(i,e)}catch(d){o=d}let a=await this.stateManager.getAccount(e.to);if(!a){if(this.common.isActivatedEIP(6800)||this.common.isActivatedEIP(7864)){let d=e.accessWitness.readAccountHeader(e.to);if(s-=d,s<m)return this.DEBUG&&wr(`Proof of absence access charged(${d}) caused OOG (-> ${s})`),e.accessWitness?.revert(),{execResult:Ie(e.gasLimit)};this.DEBUG&&wr(`Proof of absence access used (${d} gas (-> ${s}))`),e.accessWitness?.commit()}a=new Ne}if(!e.delegatecall)try{await this._addToBalance(a,e)}catch(d){o=d}this.common.isActivatedEIP(7928)&&e.codeAddress!==void 0&&e.codeAddress.toString()!==e.to.toString()&&this.blockLevelAccessList.addAddress(e.codeAddress.toString()),await this._loadCode(e);let c=!1;(!e.code||typeof e.code!="function"&&e.code.length===0)&&(c=!0,this.DEBUG&&Ve("Exit early on no code (CALL)")),o!==void 0&&(c=!0,this.DEBUG&&Ve("Exit early on value transfer overflowed (CALL)"));let f,u=!Y(e.caller.bytes,e.to.bytes);if(this.common.isActivatedEIP(7708)&&!e.delegatecall&&e.value>m&&u&&o===void 0&&(f=Su(e.caller,e.to,e.value),this.DEBUG&&Ve(`EIP-7708: Created ETH transfer log from ${e.caller} to ${e.to} value=${e.value}`)),c)return{execResult:{gasRefund:e.gasRefund,executionGasUsed:e.gasLimit-s,exceptionError:o,returnValue:new Uint8Array(0),logs:f?[f]:void 0}};let l;if(e.isCompiled){let d,h,b;this._optsCached.profiler?.enabled===!0&&(b=Ae(e.codeAddress.bytes),b=Ge(b)??b.slice(20),this.performanceLogger.hasTimer()&&(h=this.performanceLogger.pauseTimer()),d=this.performanceLogger.startTimer(b)),l=await this.runPrecompile(e.code,e.data,s),f!==void 0&&(l.logs=l.logs!==void 0?[f,...l.logs]:[f]),this._optsCached.profiler?.enabled===!0&&(this.performanceLogger.stopTimer(d,Number(l.executionGasUsed),"precompiles"),h!==void 0&&this.performanceLogger.unpauseTimer(h)),l.gasRefund=e.gasRefund}else this.DEBUG&&Ve("Start bytecode processing..."),l=await this.runInterpreter({codeAddress:e.codeAddress,...e,gasLimit:s},{initialLogs:f?[f]:void 0});return e.depth===0&&this.postMessageCleanup(),l.executionGasUsed+=e.gasLimit-s,n>m&&(l.stateGasSpilled=(l.stateGasSpilled??m)+n),{execResult:l}}async _executeCreate(e){let s=e.gasLimit,r=e.caller;if((this.common.isActivatedEIP(6800)||this.common.isActivatedEIP(7864))&&e.depth===0){let x=e.accessWitness.readAccountHeader(r);wr(`originAccessGas=${x} waived off for origin at depth=0`)}let n=await this.stateManager.getAccount(e.caller);if(n||(n=new Ne),await this._reduceSenderBalance(n,e),this.common.isActivatedEIP(3860)&&e.data.length>Number(this.common.param("maxInitCodeSize"))&&!this.allowUnlimitedInitCodeSize)return{createdAddress:e.to,execResult:{returnValue:new Uint8Array(0),exceptionError:new E(E.errorMessages.INITCODE_SIZE_VIOLATION),executionGasUsed:e.gasLimit}};e.code=e.data,e.data=e.eofCallData??new Uint8Array,e.to=await this._generateAddress(e),this.common.isActivatedEIP(6780)&&e.createdAddresses.add(e.to.toString()),this.DEBUG&&Ve(`Generated CREATE contract address ${e.to}`);let i=await this.stateManager.getAccount(e.to);if(i||(i=new Ne),this.common.isActivatedEIP(8037)){let x=await this.stateManager.getAccount(e.to)!==void 0&&!i.isEmpty();e.createdTargetAlive=x,e.depth===0&&(this.createTxTargetAlive=x)}let o=m;if(e.depth===0&&this.common.isActivatedEIP(8037)&&e.createdTargetAlive!==!0){let x=this.common.param("stateBytesPerNewAccount")*qt(this.common),S=this.chargeFrameStateGas(x,s);if(S===void 0)return this.eip2780PrepOog=!0,{createdAddress:e.to,execResult:Ie(e.gasLimit)};s=S.remaining,o+=S.spilled}if(this.common.isActivatedEIP(6800)||this.common.isActivatedEIP(7864)){let x=e.accessWitness.writeAccountBasicData(e.to)+e.accessWitness.readAccountCodeHash(e.to);if(s-=x,s<m)return this.DEBUG&&(wr(`ContractCreateInit charge(${x}) caused OOG (-> ${s})`),e.accessWitness?.revert()),{execResult:Ie(e.gasLimit)};this.DEBUG&&wr(`ContractCreateInit charged (${x} gas (-> ${s}))`),e.accessWitness?.commit()}if(i.nonce&&i.nonce>m||Y(i.codeHash,Ht)!==!0||Y(i.storageRoot,Rt)!==!0)return this.DEBUG&&Ve("Returning on address collision"),this.common.isActivatedEIP(7928)&&this.blockLevelAccessList.addAddress(e.to.toString()),{createdAddress:e.to,execResult:{returnValue:new Uint8Array(0),exceptionError:new E(E.errorMessages.CREATE_COLLISION),executionGasUsed:e.gasLimit}};await this.journal.putAccount(e.to,i),await this.stateManager.clearStorage(e.to);let a={address:e.to,code:e.code};await this._emit("newContract",a),i=await this.stateManager.getAccount(e.to),i||(i=new Ne),this.common.gteHardfork(v.SpuriousDragon)&&(i.nonce+=le),this.common.isActivatedEIP(7928)&&this.blockLevelAccessList.addNonceChange(e.to.toString(),i.nonce,this.blockLevelAccessList.blockAccessIndex);let c;try{await this._addToBalance(i,e)}catch(x){c=x}let f=!1;(e.code===void 0||typeof e.code!="function"&&e.code.length===0)&&(f=!0,this.DEBUG&&Ve("Exit early on no code (CREATE)")),c!==void 0&&(f=!0,this.DEBUG&&Ve("Exit early on value transfer overflowed (CREATE)"));let u;if(this.common.isActivatedEIP(7708)&&e.value>m&&e.to!==void 0&&!Y(e.caller.bytes,e.to.bytes)&&c===void 0&&(u=Su(e.caller,e.to,e.value),this.DEBUG&&Ve(`EIP-7708: Created ETH transfer log for CREATE from ${e.caller} to ${e.to} value=${e.value}`)),f){if(this.common.isActivatedEIP(6800)||this.common.isActivatedEIP(7864)){let x=e.accessWitness.writeAccountHeader(e.to);if(s-=x,s<m)return this.DEBUG&&Ve(`ContractCreateComplete access gas (${x}) caused OOG (-> ${s})`),e.accessWitness?.revert(),{execResult:Ie(e.gasLimit)};this.DEBUG&&Ve(`ContractCreateComplete access used (${x}) gas (-> ${s})`),e.accessWitness?.commit()}return{createdAddress:e.to,execResult:{executionGasUsed:e.gasLimit-s,gasRefund:e.gasRefund,exceptionError:c,returnValue:new Uint8Array(0),logs:u?[u]:void 0,stateGasSpilled:o>m?o:void 0}}}this.DEBUG&&Ve("Start bytecode processing...");let l=await this.runInterpreter({...e,gasLimit:s,isCreate:!0},{initialLogs:u?[u]:void 0});l.executionGasUsed+=e.gasLimit-s,o>m&&(l.stateGasSpilled=(l.stateGasSpilled??m)+o);let d=l.executionGasUsed,h=m,b=m,g=m,y=m;if(!l.exceptionError&&!this.common.isActivatedEIP(6800)){if(this.common.isActivatedEIP(8037)){let x=BigInt(l.returnValue.length);h=(x+BigInt(31))/BigInt(32)*this.common.param("codeDepositHashWordGas");let P=qt(this.common,this._block?.header.gasLimit);b=x*P,g=b<this.stateGasReservoir?b:this.stateGasReservoir,y=b-g}else h=BigInt(l.returnValue.length)*BigInt(this.common.param("createDataGas"));d=d+h+y,this.DEBUG&&wr(`Add return value size fee (${h} to gas used (-> ${d}))`)}let w=!0;!l.exceptionError&&this.common.gteHardfork(v.SpuriousDragon)&&l.returnValue.length>Number(this.common.param("maxCodeSize"))&&(w=!1);let _=!1,R=!1;if(d<=e.gasLimit&&(this.allowUnlimitedContractSize||w)?this.common.isActivatedEIP(3541)&&l.returnValue[0]===239?this.common.isActivatedEIP(3540)?Fr(e.code)?(l.executionGasUsed=d,R=!0):l={...l,...lg(e.gasLimit)}:l={...l,...lg(e.gasLimit)}:(l.executionGasUsed=d,R=!0):this.common.gteHardfork(v.Homestead)?w?(this.DEBUG&&Ve("Contract creation: out of gas"),e.accessWitness?.revert(),l={...l,...Ie(e.gasLimit)}):(this.DEBUG&&Ve("Code size exceeds maximum code size (>= SpuriousDragon)"),l={...l,...Tw(e.gasLimit)}):d-h<=e.gasLimit?(this.DEBUG&&Ve("Not enough gas to pay the code deposit fee (Frontier)"),e.accessWitness?.revert(),l={...l,...kw(d-h)},_=!0):(this.DEBUG&&Ve("Contract creation: out of gas"),e.accessWitness?.revert(),l={...l,...Ie(e.gasLimit)}),this.common.isActivatedEIP(8037)&&R){b>m&&(this.stateGasReservoir-=g,this.executionStateGasUsed+=b,y>m&&(l.stateGasSpilled=(l.stateGasSpilled??m)+y));let x=e.to.toString(),S=this.createdAccountStateGas.get(x)??m,P=b,H=this.common.param("stateBytesPerNewAccount"),T=qt(this.common,this._block?.header.gasLimit);P+=H*T,this.createdAccountStateGas.set(x,S+P)}if(s=e.gasLimit-l.executionGasUsed,!l.exceptionError&&(this.common.isActivatedEIP(6800)||this.common.isActivatedEIP(7864))){let x=e.accessWitness.writeAccountHeader(e.to);s-=x,s<m?(this.DEBUG&&Ve(`ContractCreateComplete access gas (${x}) caused OOG (-> ${s})`),e.accessWitness?.revert(),l={...l,...Ie(e.gasLimit)}):(Ve(`ContractCreateComplete access used (${x}) gas (-> ${s})`),l.executionGasUsed+=x)}if(!l.exceptionError&&l.returnValue!==void 0&&l.returnValue.length!==0){if(this.common.isActivatedEIP(6800)||this.common.isActivatedEIP(7864)){let x=e.accessWitness.writeAccountCodeChunks(e.to,0,l.returnValue.length-1);s-=x,s<m?(this.DEBUG&&Ve(`byteCodeWrite access gas (${x}) caused OOG (-> ${s})`),e.accessWitness?.revert(),l={...l,...Ie(e.gasLimit)}):(Ve(`byteCodeWrite access used (${x}) gas (-> ${s})`),e.accessWitness?.commit(),l.executionGasUsed+=x)}await this.stateManager.putCode(e.to,l.returnValue),this.common.isActivatedEIP(7928)&&this.blockLevelAccessList.addCodeChange(e.to.toString(),l.returnValue,this.blockLevelAccessList.blockAccessIndex),this.DEBUG&&Ve("Code saved on new contract creation")}else if(_&&!this.common.gteHardfork(v.Homestead)){let x=await this.stateManager.getAccount(e.to);await this.journal.putAccount(e.to,x??new Ne)}return e.depth===0&&this.postMessageCleanup(),{createdAddress:e.to,execResult:l}}async runInterpreter(e,s={}){let r=await this.stateManager.getAccount(e.to??Gt());r||(r=new Ne);let n={address:e.to??Gt(),caller:e.caller??Gt(),callData:e.data??Uint8Array.from([0]),callValue:e.value??m,code:e.code,isStatic:e.isStatic??!1,isCreate:e.isCreate??!1,depth:e.depth??0,gasPrice:this._tx.gasPrice,origin:this._tx.origin??e.caller??Gt(),block:this._block??Ml(),contract:r,codeAddress:e.codeAddress,gasRefund:e.gasRefund,chargeCodeAccesses:e.chargeCodeAccesses,blobVersionedHashes:e.blobVersionedHashes??[],accessWitness:e.accessWitness,createdAddresses:e.createdAddresses,initialLogs:s.initialLogs},i=new Jc(this,this.stateManager,this.blockchain,n,e.gasLimit,this.journal,this.performanceLogger,this._optsCached.profiler);e.selfdestruct&&(i._result.selfdestruct=e.selfdestruct),e.createdAddresses&&(i._result.createdAddresses=e.createdAddresses);let o=await i.run(e.code,s),a=i._result,c=e.gasLimit-o.runState.gasLeft;return o.exceptionError&&(o.exceptionError.error!==E.errorMessages.REVERT&&o.exceptionError.error!==E.errorMessages.INVALID_EOF_FORMAT&&(c=e.gasLimit),a={...a,logs:[],selfdestruct:new Map,createdAddresses:new Set}),e.accessWitness?.commit(),{...a,runState:{...o.runState,...a,...i._env},exceptionError:o.exceptionError,gas:o.runState?.gasLeft,executionGasUsed:c,gasRefund:o.runState.gasRefund,stateGasSpilled:o.runState.stateGasSpilled,returnValue:a.returnValue??new Uint8Array(0)}}async runCall(e){let s;(e.depth===0||e.message===void 0)&&this._optsCached.profiler?.enabled===!0&&(s=this.performanceLogger.startTimer("Initialization"));let r=e.message,n;if(!r){this._block=e.block??Ml();let a=e.caller??Gt();this._tx={gasPrice:e.gasPrice??m,origin:e.origin??a};let c=e.value??m;if(e.skipBalance===!0){n=await this.stateManager.getAccount(a),n||(n=new Ne);let f=n.balance;n.balance<c&&(n.balance=c,await this.journal.putAccount(a,n),this.common.isActivatedEIP(7928)&&this.blockLevelAccessList.addBalanceChange(a.toString(),n.balance,this.blockLevelAccessList.blockAccessIndex,f))}r=new Gs({caller:a,gasLimit:e.gasLimit??BigInt(16777215),to:e.to,value:c,data:e.data,code:e.code,depth:e.depth,isCompiled:e.isCompiled,isStatic:e.isStatic,salt:e.salt,selfdestruct:e.selfdestruct??new Map,createdAddresses:e.createdAddresses??new Set,delegatecall:e.delegatecall,blobVersionedHashes:e.blobVersionedHashes})}r.depth===0&&e.skipNonceIncrement!==!0&&(n||(n=await this.stateManager.getAccount(r.caller)),n||(n=new Ne),n.nonce++,await this.journal.putAccount(r.caller,n),this.common.isActivatedEIP(7928)&&this.blockLevelAccessList.addNonceChange(r.caller.toString(),n.nonce,this.blockLevelAccessList.blockAccessIndex),this.DEBUG&&Ve(`Update fromAccount (caller) nonce (-> ${n.nonce}))`)),await this._emit("beforeMessage",r),!r.to&&this.common.isActivatedEIP(2929)&&(r.code=r.data,this.journal.addWarmedAddress((await this._generateAddress(r)).bytes)),this.common.isActivatedEIP(7928)&&this.blockLevelAccessList?.checkpoint(),await this.journal.checkpoint(),this.common.isActivatedEIP(1153)&&this.transientStorage.checkpoint(),this.common.isActivatedEIP(8037)&&this._stateGasSnapshots.push({reservoir:this.stateGasReservoir,used:this.executionStateGasUsed,createdAccountStateGas:new Map(this.createdAccountStateGas),createdAccountIntrinsicStateGas:new Map(this.createdAccountIntrinsicStateGas)}),this.DEBUG&&(Ve("-".repeat(100)),Ve("message checkpoint"));let i;if(this.DEBUG){let{caller:a,gasLimit:c,to:f,value:u,delegatecall:l}=r;Ve(`New message caller=${a} gasLimit=${c} to=${f?.toString()??"none"} value=${u} delegatecall=${l?"yes":"no"}`)}if(r.to?(this.DEBUG&&Ve(`Message CALL execution (to: ${r.to})`),i=await this._executeCall(r)):(this.DEBUG&&Ve("Message CREATE execution (to: undefined)"),i=await this._executeCreate(r)),this.DEBUG){let{executionGasUsed:a,exceptionError:c,returnValue:f}=i.execResult;Ve(`Received message execResult: [ gasUsed=${a} exceptionError=${c?`'${c.error}'`:"none"} returnValue=${Xt(f)} gasRefund=${i.execResult.gasRefund??0} ]`)}let o=i.execResult.exceptionError;if(o&&o.error!==E.errorMessages.CODESTORE_OUT_OF_GAS&&(i.execResult.selfdestruct=new Map,i.execResult.createdAddresses=new Set,i.execResult.gasRefund=m),o&&!(this.common.hardfork()===v.Chainstart&&o.error===E.errorMessages.CODESTORE_OUT_OF_GAS)){if(i.execResult.logs=[],await this.journal.revert(),this.common.isActivatedEIP(1153)&&this.transientStorage.revert(),this.common.isActivatedEIP(7928)&&this.blockLevelAccessList?.revert(),this.common.isActivatedEIP(8037)){let a=this._stateGasSnapshots.pop();if(a!==void 0&&(this.stateGasReservoir=a.reservoir,this.executionStateGasUsed=a.used,this.createdAccountStateGas=a.createdAccountStateGas,this.createdAccountIntrinsicStateGas=a.createdAccountIntrinsicStateGas),o.error===E.errorMessages.REVERT){let c=i.execResult.stateGasSpilled??m;c>m&&(i.execResult.executionGasUsed-=c)}i.execResult.stateGasSpilled=m}this.DEBUG&&Ve("message checkpoint reverted")}else await this.journal.commit(),this.common.isActivatedEIP(1153)&&this.transientStorage.commit(),this.common.isActivatedEIP(7928)&&this.blockLevelAccessList?.commit(),this.common.isActivatedEIP(8037)&&this._stateGasSnapshots.pop(),this.DEBUG&&Ve("message checkpoint committed");return await this._emit("afterMessage",i),r.depth===0&&this._optsCached.profiler?.enabled===!0&&this.performanceLogger.stopTimer(s,0),r.accessWitness?.commit(),i}async runCode(e){this._block=e.block??Ml(),this._tx={gasPrice:e.gasPrice??m,origin:e.origin??e.caller??Gt()};let s=new Gs({code:e.code,data:e.data,gasLimit:e.gasLimit??BigInt(16777215),to:e.to??Gt(),caller:e.caller,value:e.value,depth:e.depth,selfdestruct:e.selfdestruct??new Map,isStatic:e.isStatic,blobVersionedHashes:e.blobVersionedHashes});return this.runInterpreter(s,{pc:e.pc})}getPrecompile(e){return typeof e=="string"?this.precompiles.get(e.slice(2).padStart(40,"0").toLowerCase()):this.precompiles.get(Ae(e.bytes))}runPrecompile(e,s,r){if(typeof e!="function")throw p("Invalid precompile");let n={data:s,gasLimit:r,common:this.common,_EVM:this,_debug:this.DEBUG?Bw:void 0,stateManager:this.stateManager};return e(n)}async _loadCode(e){if(!e.code){let s=this.getPrecompile(e.codeAddress);if(s)e.code=s,e.isCompiled=!0;else{if(e.code=await this.stateManager.getCode(e.codeAddress),this.common.isActivatedEIP(7702)&&Y(e.code.slice(0,3),wa)){let r=new ve(e.code.slice(3,24));e.code=await this.stateManager.getCode(r),this.common.isActivatedEIP(7928)&&this.blockLevelAccessList?.addAddress(r.toString()),e.depth===0&&this.journal.addAlwaysWarmAddress(r.toString())}e.isCompiled=!1,e.chargeCodeAccesses=!0}}}async _generateAddress(e){let s;if(e.salt)s=si(e.caller.bytes,e.salt,e.code);else{let r=await this.stateManager.getAccount(e.caller);r||(r=new Ne);let n=r.nonce-le;s=nn(e.caller.bytes,ce(n))}return new ve(s)}async _reduceSenderBalance(e,s){let r=e.balance;if(e.balance-=s.value,e.balance<m)throw new E(E.errorMessages.INSUFFICIENT_BALANCE);this.common.isActivatedEIP(7928)&&this.blockLevelAccessList.addBalanceChange(s.caller.toString(),e.balance,this.blockLevelAccessList.blockAccessIndex,r);let n=this.journal.putAccount(s.caller,e);return this.DEBUG&&Ve(`Reduced sender (${s.caller}) balance (-> ${e.balance})`),n}async _addToBalance(e,s){let r=e.balance,n=e.balance+s.value;if(n>kt)throw new E(E.errorMessages.VALUE_OVERFLOW);e.balance=n,this.common.isActivatedEIP(7928)&&(this.blockLevelAccessList.addAddress(s.to.toString()),s.value!==m&&this.blockLevelAccessList.addBalanceChange(s.to.toString(),n,this.blockLevelAccessList.blockAccessIndex,r)),await this.journal.putAccount(s.to,e),this.DEBUG&&Ve(`Added toAccount (${s.to}) balance (-> ${e.balance})`)}postMessageCleanup(){this.common.isActivatedEIP(1153)&&this.transientStorage.clear()}shallowCopy(){let e=this.common.copy();e.setHardfork(this.common.hardfork());let s={...this._optsCached,common:e,stateManager:this.stateManager.shallowCopy()};return s.stateManager.common=e,new t(s)}getPerformanceLogs(){return this.performanceLogger.getLogs()}clearPerformanceLogs(){this.performanceLogger.clear()}};Bo.supportedHardforks=[v.Chainstart,v.Homestead,v.Dao,v.TangerineWhistle,v.SpuriousDragon,v.Byzantium,v.Constantinople,v.Petersburg,v.Istanbul,v.MuirGlacier,v.Berlin,v.London,v.ArrowGlacier,v.GrayGlacier,v.MergeNetsplitBlock,v.Paris,v.Shanghai,v.Cancun,v.Prague,v.Osaka,v.Bpo1,v.Bpo2,v.Bpo3,v.Bpo4,v.Bpo5,v.Amsterdam];var bg=Ft(zt(),1);var Ef=class{constructor(){this.cache=new Map}set(e,s){this.cache.set(e,s)}get(e){return this.cache.get(e)}del(e){this.cache.delete(e)}commit(){let e=Array.from(this.cache.entries());return this.clear(),e}clear(){this.cache.clear()}size(){return this.cache.size}};var _f=class{constructor(){this.cache=new Map}set(e,s){this.cache.set(e,s)}get(e){return this.cache.get(e)}del(e){this.cache.delete(e)}commit(){let e=Array.from(this.cache.entries());return this.clear(),e}clear(){this.cache.clear()}size(){return this.cache.size}};var ko=(0,bg.default)("evm:binaryTree:aw"),hg=BigInt(1900),mg=BigInt(200),pg=BigInt(3e3),gg=BigInt(500),Sw=BigInt(6200);function Pw(t,e){let s=BigInt(t)*BigInt(ii)+BigInt(e);switch(s){case BigInt(0):return{type:oi.BasicData};case BigInt(1):return{type:oi.CodeHash};default:if(s<ni)throw Error(`No attribute yet stored >=2 and <${ni}`);if(s>=ni&&s<an){let r=s-BigInt(ni);return{type:oi.Storage,slot:r}}else if(s>=an&&s<ta){let r=Number(s)-an;return{type:oi.Code,codeOffset:r*31}}else if(s>=ta){let r=BigInt(s-ta);return{type:oi.Storage,slot:r}}else throw Error(`Invalid treeIndex=${t} chunkIndex=${e} for binary tree access`)}}var Af=class{constructor(e){this.stemCache=new _f,this.chunkCache=new Ef,this.hashFunction=e.hashFunction,this.stems=e.stems??new Map,this.chunks=e.chunks??new Map}readAccountBasicData(e){return this.touchAddressOnReadAndComputeGas(e,0,bc)}writeAccountBasicData(e){return this.touchAddressOnWriteAndComputeGas(e,0,bc)}readAccountCodeHash(e){return this.touchAddressOnReadAndComputeGas(e,0,yc)}writeAccountCodeHash(e){return this.touchAddressOnWriteAndComputeGas(e,0,yc)}readAccountHeader(e){let s=m;return s+=this.readAccountBasicData(e),s+=this.readAccountCodeHash(e),s}writeAccountHeader(e){let s=m;return s+=this.writeAccountBasicData(e),s+=this.writeAccountCodeHash(e),s}readAccountCodeChunks(e,s,r){let n=m;for(let i=Math.floor(s/31);i<=Math.floor(r/31);i++){let{treeIndex:o,subIndex:a}=nu(i);n+=this.touchAddressOnReadAndComputeGas(e,o,a)}return n}writeAccountCodeChunks(e,s,r){let n=m;for(let i=Math.floor(s/31);i<=Math.floor(r/31);i++){let{treeIndex:o,subIndex:a}=nu(i);n+=this.touchAddressOnWriteAndComputeGas(e,o,a)}return n}readAccountStorage(e,s){let{treeIndex:r,subIndex:n}=ru(s);return this.touchAddressOnReadAndComputeGas(e,r,n)}writeAccountStorage(e,s){let{treeIndex:r,subIndex:n}=ru(s);return this.touchAddressOnWriteAndComputeGas(e,r,n)}touchAddressOnWriteAndComputeGas(e,s,r){return this.touchAddressAndComputeGas(e,s,r,{isWrite:!0})}touchAddressOnReadAndComputeGas(e,s,r){return this.touchAddressAndComputeGas(e,s,r,{isWrite:!1})}touchAddressAndComputeGas(e,s,r,{isWrite:n}){let i=m,{stemRead:o,stemWrite:a,chunkRead:c,chunkWrite:f,chunkFill:u}=this.touchAddress(e,s,r,{isWrite:n});return o===!0&&(i+=hg),a===!0&&(i+=pg),c===!0&&(i+=mg),f===!0&&(i+=gg),u===!0&&(i+=Sw),ko(`touchAddressAndComputeGas=${i} address=${e} treeIndex=${s} subIndex=${r}`),i}touchAddress(e,s,r,{isWrite:n}={}){let i=!1,o=!1,a=!1,c=!1,f=!1,u=su(this.hashFunction,e,s),l=I(u),d=this.stemCache.get(l)??this.stems.get(l);d===void 0&&(i=!0,d={address:e,treeIndex:s},this.stemCache.set(l,d));let h=dm(u,typeof r=="number"?ds(r):r),b=I(h),g=this.chunkCache.get(b)??this.chunks.get(b);return g===void 0&&(a=!0,g={},this.chunkCache.set(b,g)),n===!0&&(d.write!==!0&&(o=!0,d.write=!0),g.write!==!0&&(c=!0,g.write=!0)),ko(`${b}: isWrite=${n} for stemRead=${i} stemWrite=${o} chunkRead=${a} chunkWrite=${c} chunkFill=${f}`),{stemRead:i,stemWrite:o,chunkRead:a,chunkWrite:c,chunkFill:f}}merge(e){for(let[s,r]of e.chunks.entries()){let n=s.slice(0,s.length-2),i=e.stems.get(n);if(i===void 0)throw Error(`Internal error: missing stem for the chunkKey=${s}`);let o=this.stems.get(n);o===void 0?this.stems.set(n,i):o.write=o.write!==!0?i.write:!0;let a=this.chunks.get(s);a===void 0?this.chunks.set(s,r):(a.write=a.write!==!0?r.write:!0,a.fill=a.fill!==!0?a.fill:!0)}}commit(){let e=this.stemCache.commit();for(let[r,n]of e)this.stems.set(r,n);let s=this.chunkCache.commit();for(let[r,n]of s)this.chunks.set(r,n)}revert(){this.stemCache.clear(),this.chunkCache.clear()}debugWitnessCost(){let e=0,s=0,r=0,n=0;for(let[i,{write:o}]of this.stems.entries())e++,o===!0&&s++;for(let[i,{write:o}]of this.chunks.entries())r++,o===!0&&n++;ko(`${e} stem reads, totalling ${BigInt(e)*hg} gas units`),ko(`${s} stem writes, totalling ${BigInt(s)*pg} gas units`),ko(`${r} chunk reads, totalling ${BigInt(r)*mg} gas units`),ko(`${n} chunk writes, totalling ${BigInt(n)*gg} gas units`)}*rawAccesses(){for(let e of this.chunks.keys()){let s=e.slice(0,e.length-2),r=this.stems.get(s);if(r===void 0)throw Error(`Internal error: missing stem for the chunkKey=${e}`);let{address:n,treeIndex:i}=r,o=+`0x${e.slice(e.length-2)}`;yield{address:n,treeIndex:i,chunkIndex:o,chunkKey:e}}}*accesses(){for(let e of this.rawAccesses()){let{address:s,treeIndex:r,chunkIndex:n,chunkKey:i}=e;yield{...Pw(r,n),address:s,chunkKey:i}}}};var vw=Ft(zt(),1);var Cw=Ft(zt(),1);var Lw=Ft(zt(),1);var Ow=Ft(zt(),1);var Cn=class{constructor(e){this.map=new Map,this.getStorage=e}async get(e,s){let r=Ae(e.bytes),n=this.map.get(r);if(n!==void 0){let o=Ae(s),a=n.get(o);if(a!==void 0)return a}let i=await this.getStorage(e,s);return this.put(e,s,i),i}put(e,s,r){let n=Ae(e.bytes),i=this.map.get(n);i===void 0&&(i=new Map,this.map.set(n,i));let o=Ae(s);i.has(o)===!1&&i.set(o,r)}clear(){this.map=new Map}};async function To(t,e,s){for(let r of e){if(r.balanceChanges.length===0&&r.nonceChanges.length===0&&r.codeChanges.length===0&&r.storageChanges.length===0)continue;let n=Ut(r.address),i=r.balanceChanges.at(-1),o=i?.postBalance!==void 0?ei(i.postBalance):void 0,a=r.nonceChanges.at(-1),c=a?.postNonce!==void 0?ei(a.postNonce):void 0,f=r.codeChanges.slice(-1)[0]?.newCode??void 0;f!==void 0&&await t.putCode(n,se(f));let u=await t.getAccount(n),l=o??u?.balance??0n,d=c??u?.nonce??0n,h=u?.codeHash??Ht;if(l===0n&&d===0n&&Y(h,Ht)&&r.storageChanges.length===0)await t.deleteAccount(n);else{await t.modifyAccountFields(n,{balance:o,nonce:c});for(let b of r.storageChanges){let g=b.slotChanges.slice(-1)[0].postValue;await t.putStorage(n,Q(se(b.slot),32),Q(se(g),32))}}}if(s!==void 0){let r=await t.getStateRoot();if(!Y(s,r))throw p(`Expected state root ${I(s)} but got ${I(r)}`)}}var xg=Ft(zt(),1);async function So(t,e,s){let r=await t.getAccount(e)??new Ne;if(r.nonce=s.nonce??r.nonce,r.balance=s.balance??r.balance,r.storageRoot=s.storageRoot??r.storageRoot,r.codeHash=s.codeHash??r.codeHash,r.codeSize=s.codeSize??r.codeSize,t._debug!==void 0)for(let[n,i]of Object.entries(s))t._debug(`modifyAccountFields address=${e.toString()} ${n}=${i instanceof Uint8Array?I(i):i} `);await t.putAccount(e,r)}var $l=Cs("c"),Ia=class t{constructor(e={}){this.DEBUG=!1,this.DEBUG=us("ethjs"),this._debug=(0,xg.default)("statemanager:merkle"),this.common=e.common??new es({chain:$t}),this._checkpointCount=0,this._trie=e.trie??new Et({useKeyHashing:!0,common:this.common}),this._storageTries={},this.keccakFunction=e.common?.customCrypto.keccak256??Me,this.originalStorageCache=new Cn(this.getStorage.bind(this)),this._prefixCodeHashes=e.prefixCodeHashes??!0,this._prefixStorageTrieKeys=e.prefixStorageTrieKeys??!1,this._caches=e.caches}async getAccount(e){let s=this._caches?.account?.get(e);if(s!==void 0)return s.accountRLP!==void 0?Xo(s.accountRLP):void 0;let r=await this._trie.get(e.bytes),n=r!==null?Xo(r):void 0;return this.DEBUG&&this._debug(`Get account ${e} from DB (${n?"exists":"non-existent"})`),this._caches?.account?.put(e,n),n}async putAccount(e,s){if(this.DEBUG&&this._debug(`Save account address=${e} nonce=${s?.nonce} balance=${s?.balance} contract=${s&&s.isContract()?"yes":"no"} empty=${s&&s.isEmpty()?"yes":"no"}`),this._caches?.account===void 0){let r=this._trie;s!==void 0?await r.put(e.bytes,s.serialize()):await r.del(e.bytes)}else s!==void 0?this._caches.account?.put(e,s):this._caches.account?.del(e)}async modifyAccountFields(e,s){await So(this,e,s)}async deleteAccount(e){this.DEBUG&&this._debug(`Delete account ${e}`),this._caches?.deleteAccount(e),this._caches?.account===void 0&&await this._trie.del(e.bytes)}async putCode(e,s){let r=this.keccakFunction(s);if(this._caches?.code!==void 0)this._caches.code.put(e,s);else{let n=this._prefixCodeHashes?ge($l,r):r;await this._getCodeDB().put(n,s)}this.DEBUG&&this._debug(`Update codeHash (-> ${Xt(r)}) for account ${e}`),await this.getAccount(e)===void 0&&await this.putAccount(e,new Ne),await this.modifyAccountFields(e,{codeHash:r})}async getCode(e){let s=this._caches?.code?.get(e);if(s!==void 0)return s.code??new Uint8Array(0);let r=await this.getAccount(e);if(!r)return new Uint8Array(0);if(!r.isContract())return new Uint8Array(0);let n=this._prefixCodeHashes?ge($l,r.codeHash):r.codeHash,i=await this._trie.database().get(n)??new Uint8Array(0);return this._caches?.code?.put(e,i),i}async getCodeSize(e){return(await this.getCode(e)).length}_getStorageTrie(e,s){let r=e instanceof Uint8Array?e:this.keccakFunction(e.bytes),n=Ae(r),i=this._storageTries[n];if(i===void 0){let o=this._prefixStorageTrieKeys?r.slice(0,7):void 0;i=this._trie.shallowCopy(!1,{keyPrefix:o}),s!==void 0?i.root(s.storageRoot):i.root(i.EMPTY_TRIE_ROOT),i.flushCheckpoints(),this._storageTries[n]=i}return i}_getAccountTrie(){return this._trie}_getCodeDB(){return this._trie.database()}async getStorage(e,s){if(s.length!==32)throw p("Storage key must be 32 bytes long");let r=this._caches?.storage?.get(e,s);if(r!==void 0)return fe.decode(r??new Uint8Array(0));let n=await this.getAccount(e);if(!n)return new Uint8Array;let o=await this._getStorageTrie(e,n).get(s);return this._caches?.storage?.put(e,s,o??se("0x80")),fe.decode(o??new Uint8Array(0))}async _modifyContractStorage(e,s,r){return new Promise(async n=>{let i=this._getStorageTrie(e,s);r(i,async()=>{let o=Ae(e.bytes);this._storageTries[o]=i,s.storageRoot=i.root(),await this.putAccount(e,s),n()})})}async _writeContractStorage(e,s,r,n){await this._modifyContractStorage(e,s,async(i,o)=>{if(n instanceof Uint8Array&&n.length){let a=fe.encode(n);this.DEBUG&&this._debug(`Update contract storage for account ${e} to ${Xt(n)}`),await i.put(r,a)}else this.DEBUG&&this._debug("Delete contract storage for account"),await i.del(r);o()})}async putStorage(e,s,r){if(s.length!==32)throw p("Storage key must be 32 bytes long");if(r.length>32)throw p("Storage value cannot be longer than 32 bytes");let n=await this.getAccount(e);if(!n)throw p("putStorage() called on non-existing account");r=rt(r),this._caches?.storage?.put(e,s,fe.encode(r))??await this._writeContractStorage(e,n,s,r)}async clearStorage(e){let s=await this.getAccount(e);s||(s=new Ne),this._caches?.storage?.clearStorage(e),await this._modifyContractStorage(e,s,(r,n)=>{r.root(r.EMPTY_TRIE_ROOT),n()})}async checkpoint(){this._trie.checkpoint(),this._caches?.checkpoint(),this._checkpointCount++}async commit(){await this._trie.commit(),this._caches?.commit(),this._checkpointCount--,this._checkpointCount===0&&(await this.flush(),this.originalStorageCache.clear()),this.DEBUG&&this._debug("state checkpoint committed")}async revert(){await this._trie.revert(),this._caches?.revert(),this._storageTries={},this._checkpointCount--,this._checkpointCount===0&&(await this.flush(),this.originalStorageCache.clear())}async flush(){let e=this._caches?.code?.flush()??[];for(let n of e){let i=Ut(`0x${n[0]}`),o=n[1].code;if(o===void 0)continue;let a=this.keccakFunction(o),c=this._prefixCodeHashes?ge($l,a):a;await this._getCodeDB().put(c,o),await this.getAccount(i)===void 0&&await this.putAccount(i,new Ne),await this.modifyAccountFields(i,{codeHash:a})}let s=this._caches?.storage?.flush()??[];for(let n of s){let i=Ut(`0x${n[0]}`),o=n[1],a=wt(o),c=n[2],f=fe.decode(c??new Uint8Array(0)),u=await this.getAccount(i);u&&await this._writeContractStorage(i,u,a,f)}let r=this._caches?.account?.flush()??[];for(let n of r){let i=n[0],o=wt(i),a=n[1];a.accountRLP===void 0?await this._trie.del(o):await this._trie.put(o,a.accountRLP)}}async getStateRoot(){return await this.flush(),this._trie.root()}async setStateRoot(e,s=!0){if(await this.flush(),!Y(e,this._trie.EMPTY_TRIE_ROOT)&&!await this._trie.checkRoot(e))throw p("State trie does not contain state root");this._trie.root(e),s&&this._caches?.clear(),this._storageTries={}}async dumpStorage(e){await this.flush();let s=await this.getAccount(e);if(!s)throw p("dumpStorage f() can only be called for an existing account");return this._getStorageTrie(e,s).getValueMap().then(n=>n.values)}async dumpStorageRange(e,s,r){if(!Number.isSafeInteger(r)||r<0)throw p("Limit is not a proper uint.");await this.flush();let n=await this.getAccount(e);if(!n)throw p("Account does not exist.");return this._getStorageTrie(e,n).getValueMap(s,r).then(o=>{let a=o.values,c=Object.create(null);for(let f of Object.keys(a)){let u=a[f];c[f]={key:null,value:u}}return{storage:c,nextKey:o.nextKey}})}async generateCanonicalGenesis(e){if(this._checkpointCount!==0)throw p("Cannot create genesis state with uncommitted checkpoints");this.DEBUG&&this._debug("Save genesis state into the state trie");let s=Object.keys(e);for(let r of s){let n=Ut(r),i=e[r];if(Array.isArray(i)){let[o,a,c,f]=i,u=rn({balance:o,nonce:f});if(await this.putAccount(n,u),a!==void 0&&await this.putCode(n,he(a)),c!==void 0)for(let[l,d]of c)await this.putStorage(n,he(l),he(d))}else{let o=rn({balance:i});await this.putAccount(n,o)}}await this.flush()}async hasStateRoot(e){return this._trie.checkRoot(e)}shallowCopy(e=!0){let s=this.common.copy();s.setHardfork(this.common.hardfork());let r=e?0:this._trie._opts.cacheSize,n=this._trie.shallowCopy(!1,{cacheSize:r}),i=this._prefixCodeHashes,o=this._prefixStorageTrieKeys;return new t({common:s,trie:n,prefixStorageTrieKeys:o,prefixCodeHashes:i,caches:this._caches?.shallowCopy(e)})}clearCaches(){this._caches?.clear()}getAppliedKey(e){return this._trie.appliedKey(e)}async consumeBAL(e,s){return To(this,e,s)}};var Nw=Ft(zt(),1);var NL=fe.encode(new Ne().serialize()).slice(2);var If=class t{constructor(e={}){this.accountStack=[],this.codeStack=[],this.storageStack=[],this.checkpointSync(),this.originalStorageCache=new Cn(this.getStorage.bind(this)),this.common=e.common}topAccountStack(){return this.accountStack[this.accountStack.length-1]}topCodeStack(){return this.codeStack[this.codeStack.length-1]}topStorageStack(){return this.storageStack[this.storageStack.length-1]}checkpointSync(){let e=new Map(this.topAccountStack());for(let[s,r]of e){let n=r!==void 0?Object.assign(Object.create(Object.getPrototypeOf(r)),r):void 0;e.set(s,n)}this.accountStack.push(e),this.codeStack.push(new Map(this.topCodeStack())),this.storageStack.push(new Map(this.topStorageStack()))}async getAccount(e){return this.topAccountStack().get(e.toString())}async putAccount(e,s){this.topAccountStack().set(e.toString(),s)}async deleteAccount(e){this.topAccountStack().set(e.toString(),void 0)}async modifyAccountFields(e,s){await So(this,e,s)}async getCode(e){return this.topCodeStack().get(e.toString())??new Uint8Array(0)}async putCode(e,s){this.topCodeStack().set(e.toString(),s),await this.getAccount(e)===void 0&&await this.putAccount(e,new Ne),await this.modifyAccountFields(e,{codeHash:(this.common?.customCrypto.keccak256??Me)(s)})}async getCodeSize(e){return(await this.getCode(e)).length}async getStorage(e,s){return this.topStorageStack().get(`${e.toString()}_${I(s)}`)??new Uint8Array(0)}async putStorage(e,s,r){this.topStorageStack().set(`${e.toString()}_${I(s)}`,r)}async clearStorage(e){let s=this.topStorageStack(),r=`${e.toString()}_`;for(let n of s.keys())n.startsWith(r)&&s.delete(n)}async checkpoint(){this.checkpointSync()}async commit(){this.accountStack.splice(-2,1),this.codeStack.splice(-2,1),this.storageStack.splice(-2,1)}async revert(){this.accountStack.pop(),this.codeStack.pop(),this.storageStack.pop()}async flush(){}clearCaches(){}shallowCopy(){let e=new t({common:this.common});for(let s=0;s<this.accountStack.length;s++)e.accountStack.push(new Map(this.accountStack[s])),e.codeStack.push(new Map(this.codeStack[s])),e.storageStack.push(new Map(this.storageStack[s]));return e}async consumeBAL(e,s){return To(this,e,s)}getStateRoot(){throw p("Method not implemented.")}setStateRoot(){throw p("Method not implemented.")}hasStateRoot(){throw p("Method not implemented.")}};var Mw=Ft(zt(),1);var Eg=Cs("__root__");var $w=Ft(zt(),1);async function Bf(t){let e=t??{};return e.bn254=new Ai,e.common===void 0&&(e.common=new es({chain:$t})),e.blockchain===void 0&&(e.blockchain=new xi),e.stateManager===void 0&&(e.stateManager=new If),new Bo(e)}function zl(t,e){let s=t.common.param("systemCallGasLimit");if(!t.common.isActivatedEIP(8037))return{regular:s,reservoir:m};let r=t.common.param("stateBytesPerStorageSet"),n=BigInt(16),i=qt(t.common,e),o=r*i*n;return{regular:s,reservoir:o}}function ql(t,e){if(!t.common.isActivatedEIP(8037))return null;let s=t.evm,r={reservoir:s.stateGasReservoir,used:s.executionStateGasUsed,snapshots:s._stateGasSnapshots};return s.stateGasReservoir=e,s.executionStateGasUsed=m,s._stateGasSnapshots=[],r}function Kl(t,e){if(e===null)return;let s=t.evm;s.stateGasReservoir=e.reservoir,s.executionStateGasUsed=e.used,s._stateGasSnapshots=e.snapshots}var Vw="0x649bbc62d0e31342afea4e5cd82d4049e7e1ee912fc0889aa790803be39038c5",zw=BigInt(160),qw=BigInt(256),Kw=BigInt(320),jw=BigInt(384),Ww=BigInt(512),Yw=BigInt(48),Zw=BigInt(32),Jw=BigInt(8),Xw=BigInt(96),Qw=BigInt(8),eE=576,Vl="invalid deposit log: unsupported data layout";function jl(t,e){let s=t.evm.blockLevelAccessList?.accesses[e];if(s===void 0)return;let r={};for(let[n,i]of Object.entries(s.storageChanges))r[n]=i.map(([o,a])=>[o,a]);return{nonceChanges:new Map(s.nonceChanges),balanceChanges:new Map(s.balanceChanges),codeChanges:s.codeChanges.map(([n,i])=>[n,i]),storageChanges:r,storageReads:new Set(s.storageReads)}}function Wl(t,e,s){let r=t.evm.blockLevelAccessList;if(r!==void 0){if(s===void 0){delete r.accesses[e];return}r.accesses[e]=s}}var Yl=async(t,e,s,r=!1)=>{let n=[],i=t.common;if(i.isActivatedEIP(6110)){let o=t.common._chainParams.depositContractAddress??$t.depositContractAddress;if(o===void 0)throw p("deposit contract address required with EIP 6110");let a=rE(o,e);n.push(a)}if(i.isActivatedEIP(7002)){let o=await tE(t,s);n.push(o)}if(i.isActivatedEIP(7251)){let o=await sE(t,s);n.push(o)}if(i.isActivatedEIP(8282)){let o=await _g(t,cn.BuilderDeposit,"builderDepositContractAddress",s,r);n.push(o);let a=await _g(t,cn.BuilderExit,"builderExitContractAddress",s,r);n.push(a)}return n},_g=async(t,e,s,r,n=!1)=>{let i=Q(ce(t.common.param(s)),20),o=Ut(I(i)),a=tn(t.common.param("systemAddress")),c=Ut(I(a)),f=await t.stateManager.getAccount(c);if((await t.stateManager.getCode(o)).length===0){if(n)return new qs(e,new Uint8Array(0));throw p(`system contract empty: no code at builder request contract ${o}`)}let l=c.toString(),d=jl(t,l),{regular:h,reservoir:b}=zl(t,r),g=ql(t,b),y=await t.evm.runCall({caller:c,gasLimit:h,to:o});if(Kl(t,g),Wl(t,l,d),f===void 0?await t.stateManager.deleteAccount(c):await t.stateManager.putAccount(c,f),y.execResult.exceptionError!==void 0){if(n)return new qs(e,new Uint8Array(0));throw p(`system contract call failed: builder request contract ${o} (${y.execResult.exceptionError.error})`)}let w=y.execResult.returnValue;return new qs(e,w)},tE=async(t,e)=>{let s=Q(ce(t.common.param("withdrawalRequestPredeployAddress")),20),r=Ut(I(s)),n=tn(t.common.param("systemAddress")),i=Ut(I(n)),o=await t.stateManager.getAccount(i);if(await t.stateManager.getAccount(r)===void 0)return new qs(cn.Withdrawal,new Uint8Array);let c=i.toString(),f=jl(t,c),{regular:u,reservoir:l}=zl(t,e),d=ql(t,l),h=await t.evm.runCall({caller:i,gasLimit:u,to:r});Kl(t,d),Wl(t,c,f),o===void 0?await t.stateManager.deleteAccount(i):await t.stateManager.putAccount(i,o);let b=h.execResult.returnValue;return new qs(cn.Withdrawal,b)},sE=async(t,e)=>{let s=Q(ce(t.common.param("consolidationRequestPredeployAddress")),20),r=Ut(I(s)),n=tn(t.common.param("systemAddress")),i=Ut(I(n)),o=await t.stateManager.getAccount(i);if(await t.stateManager.getAccount(r)===void 0)return new qs(cn.Consolidation,new Uint8Array(0));let c=i.toString(),f=jl(t,c),{regular:u,reservoir:l}=zl(t,e),d=ql(t,l),h=await t.evm.runCall({caller:i,gasLimit:u,to:r});Kl(t,d),Wl(t,c,f),o===void 0?await t.stateManager.deleteAccount(i):await t.stateManager.putAccount(i,o);let b=h.execResult.returnValue;return new qs(cn.Consolidation,b)},rE=(t,e)=>{let s=new Uint8Array(0),r=t.toLowerCase();for(let[n,i]of e.entries())for(let o=0;o<i.receipt.logs.length;o++){let a=i.receipt.logs[o],[c,f,u]=a;if(f.length>0&&I(f[0])===Vw&&r===I(c).toLowerCase()){let{pubkey:l,withdrawalCredentials:d,amount:h,signature:b,index:g}=nE(u),y=ge(l,d,h,b,g);s=ge(s,y)}}return new qs(cn.Deposit,s)};function nE(t){if(t.length!==eE)throw p(Vl);let e=G(t.slice(0,32)),s=G(t.slice(32,64)),r=G(t.slice(64,96)),n=G(t.slice(96,128)),i=G(t.slice(128,160));if(e!==zw||s!==qw||r!==Kw||n!==jw||i!==Ww)throw p(Vl);let o=Number(e),a=Number(s),c=Number(r),f=Number(n),u=Number(i),l=G(t.slice(o,o+32)),d=G(t.slice(a,a+32)),h=G(t.slice(c,c+32)),b=G(t.slice(f,f+32)),g=G(t.slice(u,u+32));if(l!==Yw||d!==Zw||h!==Jw||b!==Xw||g!==Qw)throw p(Vl);let y=Number(l),w=Number(d),_=Number(h),R=Number(b),x=Number(g),S=t.slice(o+32,o+32+y),P=t.slice(a+32,a+32+w),H=t.slice(c+32,c+32+_),T=t.slice(f+32,f+32+R),U=t.slice(u+32,u+32+x);return{pubkey:S,withdrawalCredentials:P,amount:H,signature:T,index:U}}var Ag=Ft(zt(),1);function kf(t,e){if(t.length===0)return;let s=0,r=0,n=0,i=["tag","calls","avgTimePerCall","totalTime","staticGasUsed","dynamicGasUsed","gasUsed","staticGas","millionGasPerSecond","blocksPerSlot"],o=["tag","calls","ms/call","total (ms)","sgas","dgas","total (s+d)","static fee","Mgas/s","BpS"];function a(x,S){return" "+x.toString().padStart(S," ")+" "}function c(x){return a(x,0).length-2}let f=[];for(let x of t){let S=0;f[S]=Math.max(f[S]??0,c(o[S]));for(let P of i)if(x[P]!==void 0)switch(f[S]=Math.max(f[S]??0,c(x[P])),S++,P){case"calls":s+=x[P];break;case"totalTime":r+=x[P];break;case"gasUsed":n+=x[P];break}}for(let x in f)f[x]=Math.max(f[x]??0,c(o[x]));let u=f.reduce((x,S)=>x+S,0)+f.length*3-1,h=3e7/12e3,b=n/r,g=Math.round(b)/1e3,y=Math.round(b/h*1e3)/1e3;console.log("+== "+e+" ==+"),console.log(`+== Calls: ${s}, Total time: ${Math.round(r*1e3)/1e3}ms, Total gas: ${n}, MGas/s: ${g}, Blocks per Slot (BpS): ${y} ==+`);let w="|"+"-".repeat(u)+"|";console.log(w);let _="";for(let x in f)_+="|"+a(o[x],f[x]);_+="|",console.log(_);for(let x of t){let S="",P=0;for(let H of i)x[H]!==void 0&&(S+="|"+a(x[H],f[P]),P++);S+="|",console.log(S)}let R="+"+"-".repeat(u)+"+";console.log(R)}var rR=(0,Ag.default)("vm:block"),Po=Ut("0x000F3df6D732807Ef1319fB7B8bB8522d0Beac02");async function Ig(t,e,s){if(!t.common.isActivatedEIP(2935))throw p("Cannot call `accumulateParentBlockHash`: EIP 2935 is not active");let r=new ve(tn(t.common.param("historyStorageAddress"))),n=t.common.param("historyServeWindow");if((await t.stateManager.getCode(r)).length===0){t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addAddress(r.toString());return}async function o(a,c,f){let u=f%n;if(a.common.isActivatedEIP(7864)){if(a.evm.systemBinaryTreeAccessWitness===void 0)throw Error("systemBinaryTreeAccessWitness required if binary tree (EIP-7864) is activated");a.evm.systemBinaryTreeAccessWitness.writeAccountStorage(r,u)}let l=Q(ce(u),32);a.common.isActivatedEIP(7928)&&a.evm.blockLevelAccessList.addStorageWrite(r.toString(),l,c,a.evm.blockLevelAccessList.blockAccessIndex),await a.stateManager.putStorage(r,l,c)}await o(t,s,e-le),await t.evm.journal.cleanup()}async function Bg(t,e,s){if(!t.common.isActivatedEIP(4788))throw p("Cannot call `accumulateParentBeaconBlockRoot`: EIP 4788 is not active");let r=BigInt(t.common.param("historicalRootsLength")),n=s%r,i=n+r;if((await t.stateManager.getCode(Po)).length===0){t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addAddress(Po.toString());return}t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addStorageWrite(Po.toString(),Q(ce(n),32),ce(s),t.evm.blockLevelAccessList.blockAccessIndex),await t.stateManager.putStorage(Po,Q(ce(n),32),ce(s)),t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addStorageWrite(Po.toString(),Q(ce(i),32),e,t.evm.blockLevelAccessList.blockAccessIndex),await t.stateManager.putStorage(Po,Q(ce(i),32),e),await t.evm.journal.cleanup()}function kg(t,e){let r=t/BigInt(32)*BigInt(e);return t+r}async function Zl(t,e,s,r){let n=await t.stateManager.getAccount(e);if(n===void 0){if(r.isActivatedEIP(7864)===!0&&s!==m){if(t.systemBinaryTreeAccessWitness===void 0)throw Error("systemBinaryTreeAccessWitness required if binary tree (EIP-7864) is activated");t.systemBinaryTreeAccessWitness.writeAccountHeader(e)}n=new Ne}let i=n.balance;if(n.balance+=s,r.isActivatedEIP(7928)&&(s===m?t.blockLevelAccessList?.addAddress(e.toString()):t.blockLevelAccessList.addBalanceChange(e.toString(),n.balance,t.blockLevelAccessList.blockAccessIndex,i)),await t.journal.putAccount(e,n),r.isActivatedEIP(7864)===!0&&s!==m){if(t.systemBinaryTreeAccessWitness===void 0)throw Error("systemBinaryTreeAccessWitness required if binary tree (EIP-7864) is activated");t.systemBinaryTreeAccessWitness.writeAccountBasicData(e),t.systemBinaryTreeAccessWitness.readAccountCodeHash(e)}return n}function Jl(t,e){let s=fe.encode([t.stateRoot??(t.status===0?Uint8Array.from([]):se("0x01")),ce(t.cumulativeBlockGasUsed),t.bitvector,t.logs]);return e===Ze.Legacy?s:ge(ds(e),s)}var Co={Reverted:"reverted",Build:"build",Pending:"pending"},Sf=class{get transactionReceipts(){return this.transactionResults.map(e=>e.receipt)}get minerValue(){return this._minerValue}constructor(e,s){if(this.gasUsed=m,this.blockRegularGasUsed=m,this.blockStateGasUsed=m,this.blobGasUsed=m,this._minerValue=m,this.transactions=[],this.transactionResults=[],this.checkpointed=!1,this.blockStatus={status:Co.Pending},this.vm=e,this.blockOpts={putBlockIntoBlockchain:!0,...s.blockOpts,common:this.vm.common},this.headerData={...s.headerData,parentHash:s.headerData?.parentHash??s.parentBlock.hash(),number:s.headerData?.number??s.parentBlock.header.number+le,gasLimit:s.headerData?.gasLimit??s.parentBlock.header.gasLimit,timestamp:s.headerData?.timestamp??Math.round(Date.now()/1e3)},this.withdrawals=s.withdrawals?.map(gc),this.vm.common.isActivatedEIP(1559)&&typeof this.headerData.baseFeePerGas>"u"&&(this.headerData.number===e.common.hardforkBlock(v.London)?this.headerData.baseFeePerGas=e.common.param("initialBaseFee"):this.headerData.baseFeePerGas=s.parentBlock.header.calcNextBaseFee()),typeof this.headerData.gasLimit>"u"&&(this.headerData.number===e.common.hardforkBlock(v.London)?this.headerData.gasLimit=s.parentBlock.header.gasLimit*lt:this.headerData.gasLimit=s.parentBlock.header.gasLimit),this.vm.common.isActivatedEIP(4844)&&typeof this.headerData.excessBlobGas>"u"&&(this.headerData.excessBlobGas=s.parentBlock.header.calcNextExcessBlobGas(this.vm.common)),this.vm.common.isActivatedEIP(7843)&&typeof this.headerData.slotNumber>"u"){let r=s.parentBlock.header.slotNumber;this.headerData.slotNumber=r!==void 0?r+le:m}this.vm.common.isActivatedEIP(7928)&&(this.vm.evm.blockLevelAccessList=Qo())}checkStatus(){if(this.blockStatus.status===Co.Build)throw p("Block has already been built");if(this.blockStatus.status===Co.Reverted)throw p("State has already been reverted")}getStatus(){return this.blockStatus}async transactionsTrie(){return bo(this.transactions,new Et({common:this.vm.common}))}logsBloom(){let e=new fn(void 0,this.vm.common);for(let s of this.transactionResults)e.or(s.bloom);return e.bitvector}async receiptTrie(){if(this.transactionResults.length===0)return Rt;let e=new Et({common:this.vm.common});for(let[s,r]of this.transactionResults.entries()){let n=this.transactions[s],i=Jl(r.receipt,n.type);await e.put(fe.encode(s),i)}return e.root()}async rewardMiner(){let e=this.vm.common.param("minerReward"),s=kg(e,0),r=this.headerData.coinbase!==void 0?new ve(he(this.headerData.coinbase)):Gt();await Zl(this.vm.evm,r,s,this.vm.common)}async processWithdrawals(){for(let e of this.withdrawals??[]){let{address:s,amount:r}=e;r!==m&&await Zl(this.vm.evm,s,r*Kd,this.vm.common)}}async addTransaction(e,{skipHardForkValidation:s,allowNoBlobs:r}={}){this.checkStatus(),this.checkpointed||(await this.vm.evm.journal.checkpoint(),this.checkpointed=!0);let n=_e(this.headerData.gasLimit,be.BigInt),i=this.vm.common.param("blobGasPerBlob");if(this.vm.common.isActivatedEIP(8037)){if(Pu(e.gasLimit,e.common.param("maxTransactionGasLimit"),n,this.blockRegularGasUsed,this.blockStateGasUsed))throw p("tx has a higher gas limit than the remaining gas in the block")}else if(e.gasLimit>n-this.gasUsed)throw p("tx has a higher gas limit than the remaining gas in the block");let o;if(e instanceof En){let{maxBlobGasPerBlock:l}=this.vm.common.getBlobGasSchedule();if(e.networkWrapperVersion===wn.EIP4844&&this.vm.common.isActivatedEIP(7594))throw Error("eip4844 blob transaction for eip7594 activated fork");if(e.networkWrapperVersion===wn.EIP7594&&!this.vm.common.isActivatedEIP(7594))throw Error("eip7594 blob transaction but eip not yet activated");if(this.blockOpts.common?.isActivatedEIP(4844)===!1)throw Error("eip4844 not activated yet for adding a blob transaction");let d=e;if(d.blobs===void 0&&r!==!0)throw p("blobs missing for 4844 transaction");if(this.blobGasUsed+BigInt(d.numBlobs())*i>l)throw p("block blob gas limit reached");o=this.blobGasUsed}let c={header:{...this.headerData,gasUsed:this.gasUsed,blobGasUsed:o},transactions:this.transactions},f=li(c,this.blockOpts);this.vm.common.isActivatedEIP(7928)&&this.vm.evm.blockLevelAccessList!==void 0&&(this.vm.evm.blockLevelAccessList.blockAccessIndex=this.transactions.length+1);let u=await Tf(this.vm,{tx:e,block:f,skipHardForkValidation:s});if(e instanceof En){let l=e;this.blobGasUsed+=BigInt(l.blobVersionedHashes.length)*i,e=zm(l,{common:this.blockOpts.common})}return this.transactions.push(e),this.transactionResults.push(u),this.vm.common.isActivatedEIP(8037)&&u.txRegularGas!==void 0?(this.blockRegularGasUsed+=u.txRegularGas,this.blockStateGasUsed+=u.txStateGas??m,this.gasUsed=this.blockRegularGasUsed>this.blockStateGasUsed?this.blockRegularGasUsed:this.blockStateGasUsed):this.gasUsed+=u.blockGasSpent,this._minerValue+=u.minerValue,u}async revert(){this.checkpointed&&(await this.vm.evm.journal.revert(),this.checkpointed=!1),this.blockStatus={status:Co.Reverted}}async build(e){this.checkStatus();let s=this.blockOpts,r=this.vm.common.consensusType();r===Rs.ProofOfWork&&await this.rewardMiner(),this.vm.common.isActivatedEIP(7928)&&this.vm.evm.blockLevelAccessList!==void 0&&(this.vm.evm.blockLevelAccessList.blockAccessIndex=this.transactions.length+1),await this.processWithdrawals();let n=await this.transactionsTrie(),i=this.withdrawals?await go(this.withdrawals,new Et({common:this.vm.common})):void 0,o=await this.receiptTrie(),a=this.logsBloom(),c=this.gasUsed,f=this.headerData.timestamp??m,u;this.vm.common.isActivatedEIP(4844)&&(u=this.blobGasUsed);let l,d;if(this.vm.common.isActivatedEIP(7685)){let _=this.vm.common.customCrypto.sha256??Mt;l=await Yl(this.vm,this.transactionResults,this.headerData.gasLimit!==void 0?G(he(this.headerData.gasLimit)):void 0,!0),d=Uc(l,_)}let h=await this.vm.stateManager.getStateRoot(),b={...this.headerData,stateRoot:h,transactionsTrie:n,withdrawalsRoot:i,receiptTrie:o,logsBloom:a,gasUsed:c,timestamp:f,blobGasUsed:u,requestsHash:d};if(this.vm.common.isActivatedEIP(7928)&&this.vm.evm.blockLevelAccessList!==void 0){let _=_e(this.headerData.gasLimit,be.BigInt);Qd(this.vm.evm.blockLevelAccessList,_),b.blockAccessListHash=this.vm.evm.blockLevelAccessList.hash()}r===Rs.ProofOfWork&&(b.nonce=e?.nonce??b.nonce,b.mixHash=e?.mixHash??b.mixHash);let g={header:b,transactions:this.transactions,withdrawals:this.withdrawals},y,w=this.blockOpts.cliqueSigner;return w!==void 0?y=Zm(g,w,this.blockOpts):y=li(g,s),this.blockOpts.putBlockIntoBlockchain===!0&&await this.vm.blockchain.putBlock(y),this.blockStatus={status:Co.Build,block:y},this.checkpointed&&(await this.vm.evm.journal.commit(),this.checkpointed=!1),{block:y,requests:l,blockLevelAccessList:this.vm.evm.blockLevelAccessList}}async initState(){if(this.vm.common.isActivatedEIP(4788)){this.checkpointed||(await this.vm.evm.journal.checkpoint(),this.checkpointed=!0);let{parentBeaconBlockRoot:e,timestamp:s}=this.headerData,r=_e(s??0,be.BigInt),n=_e(e,be.Uint8Array)??new Uint8Array(32);await Bg(this.vm,n,r)}if(this.vm.common.isActivatedEIP(2935)){this.checkpointed||(await this.vm.evm.journal.checkpoint(),this.checkpointed=!0);let{parentHash:e,number:s}=this.headerData,r=_e(s??0,be.BigInt),n=_e(e,be.Uint8Array)??new Uint8Array(32);await Ig(this.vm,r,n)}}};async function Xl(t,e){let s=new Sf(t,e);return await s.initState(),s}var Tg={1:{maxRefundQuotient:2,blobGasPerBlob:0,maxBlobGasPerBlock:0,targetBlobGasPerBlock:0,minerReward:"5000000000000000000"},609:{minerReward:"3000000000000000000"},1013:{minerReward:"2000000000000000000"},1559:{elasticityMultiplier:2,initialBaseFee:1e9},2935:{historyStorageAddress:"0x0000F90827F1C53A10CB7A02335B175320002935",historyServeWindow:8191,systemAddress:Cr},3529:{maxRefundQuotient:5},4844:{targetBlobGasPerBlock:393216,blobGasPerBlob:131072,maxBlobGasPerBlock:786432,blobGasPriceUpdateFraction:3338477,minBlobGas:1},4788:{historicalRootsLength:8191},7002:{systemAddress:Cr,withdrawalRequestPredeployAddress:"0x00000961EF480EB55E80D19AD83579A64C007002",systemCallGasLimit:3e7},7251:{systemAddress:Cr,consolidationRequestPredeployAddress:"0x0000BBDDC7CE488642FB579F8B00F3A590007251",systemCallGasLimit:3e7},7691:{targetBlobGasPerBlock:786432,maxBlobGasPerBlock:1179648,blobGasPriceUpdateFraction:5007716},8282:{systemAddress:Cr,builderDepositContractAddress:"0x0000BFF46984E3725691FA540A8C7589300D8282",builderExitContractAddress:"0x000064D678505AD48F8CCB093BC65613800E8282",systemCallGasLimit:3e7}};var Ba=class{constructor(e={}){this._isInitialized=!1,this.DEBUG=!1,this.common=e.common,this.common.updateParams(e.params??Tg),this.stateManager=e.stateManager,this.blockchain=e.blockchain,this.evm=e.evm,this.events=new dn.default,this._emit=async(s,r)=>{let n=this.events.listeners(s);for(let i of n)i.length===2?await new Promise(o=>{i(r,o)}):i(r)},this._opts=e,this._setHardfork=e.setHardfork??!1,this.DEBUG=us("ethjs")}async shallowCopy(e=!0){let s=this.common.copy();s.setHardfork(this.common.hardfork());let r=this.blockchain.shallowCopy(),n=this.stateManager.shallowCopy(e),i={...this.evm._optsCached,common:this._opts.evmOpts?.common?.copy()??s,blockchain:this._opts.evmOpts?.blockchain?.shallowCopy()??r,stateManager:this._opts.evmOpts?.stateManager?.shallowCopy(e)??n},o=await Bf(i);return Pf({stateManager:n,blockchain:this.blockchain,common:s,evm:o,setHardfork:this._setHardfork,profilerOpts:this._opts.profilerOpts})}errorStr(){let e="";try{e=this.common.hardfork()}catch{e="error"}return`vm hf=${e}`}};async function Pf(t={}){let e=t.stateManager!==void 0;if(t.common===void 0&&(t.common=new es({chain:$t})),t.stateManager===void 0&&(t.stateManager=new Ia({common:t.common})),t.blockchain===void 0&&(t.blockchain=new xi),t.profilerOpts!==void 0){let s=t.profilerOpts;if(s.reportAfterBlock===!0&&s.reportAfterTx===!0)throw p("Cannot have `reportProfilerAfterBlock` and `reportProfilerAfterTx` set to `true` at the same time")}if(t.evm!==void 0&&t.evmOpts!==void 0)throw p("the evm and evmOpts options cannot be used in conjunction");if(t.evm===void 0){let s=!1;(t.profilerOpts?.reportAfterBlock===!0||t.profilerOpts?.reportAfterTx===!0)&&(s=!0);let r=t.evmOpts??{};t.evm=await Bf({common:t.common,stateManager:t.stateManager,blockchain:t.blockchain,profiler:{enabled:s},...r})}if(t.activatePrecompiles===!0&&!e){await t.evm.journal.checkpoint();for(let[s]of Io(t.common)){let r=new ve(wt(s)),n=await t.evm.stateManager.getAccount(r);if(n===void 0){n=new Ne;let i=rn({balance:1,storageRoot:n.storageRoot});await t.evm.stateManager.putAccount(r,i)}}await t.evm.journal.commit()}return new Ba(t)}var eh=Ft(zt(),1);var Pt=(0,eh.default)("vm:tx"),Ql=(0,eh.default)("vm:tx:gas"),Zs=pa(),Ys=!1,Rg="EVM journal init, address/slot warming, fee validation",Sg="Balance/Nonce checks and update",iE="Execution",Pg="Logs, gas usage, account/miner balances",Cg="Accounts clean up",vg="Access list label",Lg="Journal/cache cleanup",Og="Receipts",Ng="Entire tx",Cf=new Uint8Array([239,1,0]);async function oE(t,e,s,r,n,i){let o=r,a=e.authorizationList,c=new Map,f=new Set,u=new Set,l=new Set([s.toString()]);e.to!==void 0&&e.value>m&&l.add(e.to.toString());let d=e.common.isActivatedEIP(8037),h=g=>{if(g===m)return!0;if(t.evm.stateGasReservoir>=g)t.evm.stateGasReservoir-=g;else if(t.evm.stateGasReservoir+i>=g){let y=g-t.evm.stateGasReservoir;t.evm.stateGasReservoir=m,i-=y}else return!1;return t.evm.executionStateGasUsed+=g,!0},b=()=>{};for(let g=0;g<a.length;g++){let y=a[g],w=y[0],_=G(w);if(_!==m&&_!==t.common.chainId()){b();continue}let R=y[2];if(G(R)>=Pr){b();continue}let x=y[5];if(G(x)>Yo){b();continue}if(G(y[3])>le){b();continue}let P;try{P=cm(y)}catch{b();continue}let H=await t.stateManager.getAccount(P),T=H!==void 0,U=H??new Ne;if(t.evm.journal.addAlwaysWarmAddress(P.toString()),t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addAddress(P.toString()),U.isContract()){let pe=await t.stateManager.getCode(P);if(!Y(pe.slice(0,3),Cf)){b();continue}}if(U.nonce!==G(R)){b();continue}if(T&&!d){let pe=e.common.param("perEmptyAccountCost")-e.common.param("perAuthBaseGas");o+=pe}let O=t.common.isActivatedEIP(7928)||t.common.isActivatedEIP(8037)?await t.stateManager.getCode(P):void 0;if(d){let pe=t.common.param("stateBytesPerNewAccount"),Ee=t.common.param("stateBytesPerAuthBase"),A=qt(t.common,n?.header.gasLimit),B=P.toString(),q=O!==void 0&&O.length>=3&&Y(O.slice(0,3),Cf);c.has(B)||c.set(B,q);let Z=c.get(B),K=Y(y[1],new Uint8Array(20));if(!l.has(B)){let ee=e.common.param("accountWriteGas");if(i<ee)return{gasRefund:o,gasLimit:i,oog:!0};i-=ee,l.add(B)}let D=m;if(!T&&!f.has(B)&&(D+=pe,f.add(B)),!K&&!q&&!Z&&!u.has(B)&&(D+=Ee,u.add(B)),!h(D*A))return{gasRefund:o,gasLimit:i,oog:!0}}U.nonce++,await t.evm.journal.putAccount(P,U),t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addNonceChange(P.toString(),U.nonce,t.evm.blockLevelAccessList.blockAccessIndex);let L=y[1],F=t.common.isActivatedEIP(7928)||t.common.isActivatedEIP(8037)?O:void 0;if(Y(L,new Uint8Array(20)))await t.stateManager.putCode(P,new Uint8Array),t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addCodeChange(P.toString(),new Uint8Array,t.evm.blockLevelAccessList.blockAccessIndex,F);else{let pe=ge(Cf,L);await t.stateManager.putCode(P,pe),t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addCodeChange(P.toString(),pe,t.evm.blockLevelAccessList.blockAccessIndex,F)}}return{gasRefund:o,gasLimit:i,oog:!1}}async function aE(t,e){if(e.execResult.selfdestruct===void 0)return;let s=new Set,r=new Map,n=[],i=[...e.execResult.selfdestruct.entries()].sort(([o],[a])=>o.localeCompare(a));for(let[o]of i){let a=new ve(se(o));if(!(t.common.isActivatedEIP(6780)&&!e.execResult.createdAddresses.has(a.toString()))){if(t.common.isActivatedEIP(8246))if(await t.stateManager.getAccount(a)!==void 0){await t.stateManager.putCode(a,new Uint8Array),await t.stateManager.clearStorage(a);let c=await t.stateManager.getAccount(a);c!==void 0&&(c.nonce=m,await t.evm.journal.putAccount(a,c)),r.set(a.toString(),c?.balance??m)}else r.set(a.toString(),m);else{if(t.common.isActivatedEIP(7708)){let f=(await t.stateManager.getAccount(a))?.balance??m;f>m&&n.push(tp(a,f))}await t.evm.journal.deleteAccount(a)}s.add(a.toString()),t.DEBUG&&Pt(`tx selfdestruct on address=${a}`)}}n.length>0&&(e.execResult.logs=[...e.execResult.logs??[],...n]),s.size>0&&t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.cleanupSelfdestructed([...s],t.common.isActivatedEIP(8246)?r:void 0)}function cE(t){let e=[];for(let[s,r]of t.evm.journal.accessList){let n={address:`0x${s}`,storageKeys:[]};for(let i of r)n.storageKeys.push(`0x${i}`);e.push(n)}return e}async function fE(t,e,s,r,n){let i;t.common.consensusType()===Rs.ProofOfAuthority?i=wu(s?.header??Zs):i=s?.header.coinbase??Zs.coinbase;let o=await e.getAccount(i);o===void 0&&(o=new Ne),r.minerValue=t.common.isActivatedEIP(1559)?r.totalGasSpent*n:r.amountSpent;let a=o.balance;o.balance+=r.minerValue,t.common.isActivatedEIP(7928)&&(r.minerValue!==m?t.evm.blockLevelAccessList.addBalanceChange(i.toString(),o.balance,t.evm.blockLevelAccessList.blockAccessIndex,a):t.evm.blockLevelAccessList.addAddress(i.toString())),await t.evm.journal.putAccount(i,o),t.DEBUG&&Pt(`tx update miner account (${i}) balance (-> ${o.balance})`)}async function Tf(t,e){if(t._opts.profilerOpts?.reportAfterTx===!0&&(Ys=!0),Ys){let r=`Profiler run - Tx ${I(e.tx.hash())}`;console.log(r),console.time(Rg),console.time(Ng)}if(e.skipHardForkValidation!==!0&&e.block!==void 0&&(e.tx.common.hardfork()!==e.block.common.hardfork()&&e.tx.common.setHardfork(e.block.common.hardfork()),e.block.common.hardfork()!==t.common.hardfork())){let r=Bs("block has a different hardfork than the vm",t,e.block,e.tx);throw p(r)}let s=e.block?.header.gasLimit??Zs.gasLimit;if(e.skipBlockGasLimitValidation!==!0&&s<e.tx.gasLimit){let r=Bs("tx has a higher gas limit than the block",t,e.block,e.tx);throw p(r)}if(await t.evm.journal.cleanup(),e.reportAccessList===!0&&t.evm.journal.startReportingAccessList(),e.reportPreimages===!0&&t.evm.journal.startReportingPreimages(),await t.evm.journal.checkpoint(),t.DEBUG&&(Pt("-".repeat(100)),Pt("tx checkpoint")),e.tx.supports(ot.EIP2718TypedTransaction)&&t.common.isActivatedEIP(2718)){if(!t.common.isActivatedEIP(2930)){await t.evm.journal.revert();let n=Bs("Cannot run transaction: EIP 2930 is not activated.",t,e.block,e.tx);throw p(n)}if(e.tx.supports(ot.EIP1559FeeMarket)&&!t.common.isActivatedEIP(1559)){await t.evm.journal.revert();let n=Bs("Cannot run transaction: EIP 1559 is not activated.",t,e.block,e.tx);throw p(n)}let r=e.tx;for(let n of r.accessList){let[i,o]=n,a=Ae(i);t.evm.journal.addAlwaysWarmAddress(a,!0);for(let c of o)t.evm.journal.addAlwaysWarmSlot(a,Ae(c),!0)}}try{let r=await dE(t,e);return await t.evm.journal.commit(),t.DEBUG&&Pt("tx checkpoint committed"),r}catch(r){throw await t.evm.journal.revert(),t.DEBUG&&Pt("tx checkpoint reverted"),r}finally{if(t.common.isActivatedEIP(2929)&&t.evm.journal.cleanJournal(),t.evm.stateManager.originalStorageCache.clear(),Ys){console.timeEnd(Ng);let r=t.evm.getPerformanceLogs();r.precompiles.length===0&&r.opcodes.length===0&&console.log("No precompile or opcode execution."),kf(r.precompiles,"Precompile performance"),kf(r.opcodes,"Opcodes performance"),t.evm.clearPerformanceLogs()}}}async function dE(t,e){let s=t.stateManager,r,n;if(t.common.isActivatedEIP(7864)){if(t.evm.binaryTreeAccessWitness===void 0)throw Error("Binary tree access witness needed for execution of binary tree blocks");if(!("verifyBinaryPostState"in t.stateManager))throw p("Binary tree State Manager needed for execution of binary tree blocks");r=t.evm.binaryTreeAccessWitness,n=new Af({hashFunction:t.evm.binaryTreeAccessWitness.hashFunction})}let{tx:i,block:o}=e;if(i.value<m)throw p(`value field cannot be negative, received ${i.value}`);await t._emit("beforeTx",i);let a=i.getSenderAddress();if(t.DEBUG&&Pt(`New tx run hash=${e.tx.isSigned()?I(e.tx.hash()):"unsigned"} sender=${a}`),t.common.isActivatedEIP(2929)){let W=t.evm.precompiles;for(let[oe]of W.entries())t.evm.journal.addAlwaysWarmAddress(oe);if(t.evm.journal.addAlwaysWarmAddress(a.toString()),i.to!==void 0&&t.evm.journal.addAlwaysWarmAddress(Ae(i.to.bytes)),t.common.isActivatedEIP(3651)){let oe=o?.header.coinbase.bytes??Zs.coinbase.bytes;t.evm.journal.addAlwaysWarmAddress(Ae(oe))}}let c=i.getIntrinsicGas(),f=ho(i,a),u=m;t.evm.eip7928CallPostTargetOog=!1;let{intrinsicRegular:l,intrinsicState:d}=sp(i.common,i,o?.header.gasLimit,a),h=l+d,b=i.gasLimit,g=Xn(h,f);if(b<g){let W=Bs(`INTRINSIC_GAS_TOO_LOW: tx gas limit ${Number(b)} is lower than the minimum gas limit of ${Number(g)}`,t,o,i);throw p(W)}if(t.common.isActivatedEIP(8037)){let W=i.common.param("maxTransactionGasLimit"),oe=Xn(l,f);if(oe>W){let ye=Bs(`Transaction intrinsic regular gas ${oe} exceeds the EIP-7825 cap (${W})`,t,o,i);throw p(ye)}let ke=b-h,Ce=W>l?W-l:m,Oe=ke<Ce?ke:Ce;u=ke-Oe,b=Oe}else b-=c;if(t.DEBUG&&Ql(`Subtracting base fee (${c}) from gasLimit (-> ${b})`),t.common.isActivatedEIP(1559)){let W="maxFeePerGas"in i?i.maxFeePerGas:i.gasPrice,oe=o?.header.baseFeePerGas??Zs.baseFeePerGas;if(W<oe){let ke=Bs(`Transaction's ${"maxFeePerGas"in i?"maxFeePerGas":"gasPrice"} (${W}) is less than the block's baseFeePerGas (${oe})`,t,o,i);throw p(ke)}}Ys&&(console.timeEnd(Rg),console.time(Sg));let y=await s.getAccount(a);y===void 0&&(y=new Ne);let{nonce:w,balance:_}=y;if(t.DEBUG&&Pt(`Sender's pre-tx balance is ${_}`),!Y(y.codeHash,Ht))switch(t.common.isActivatedEIP(7702)){case!0:{let oe=await s.getCode(a);if(Y(oe.slice(0,3),Cf))break}default:{let oe=Bs("invalid sender address, address is not EOA (EIP-3607)",t,o,i);throw p(oe)}}let R=o?.header.baseFeePerGas??Zs.baseFeePerGas,x=i.getUpfrontCost(R);if(_<x)if(e.skipBalance===!0&&y.balance<x){if(i.supports(ot.EIP1559FeeMarket)===!1){let W=y.balance;y.balance=x,await t.evm.journal.putAccount(a,y),t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addBalanceChange(a.toString(),y.balance,t.evm.blockLevelAccessList.blockAccessIndex,W)}}else{let W=Bs(`sender doesn't have enough funds to send tx. The upfront cost is: ${x} and the sender's account (${a}) only has: ${_}`,t,o,i);throw p(W)}let S=i.value,P=m,H=m;if(i.supports(ot.EIP1559FeeMarket)&&(S+=i.gasLimit*i.maxFeePerGas),Rr(i)){if(!t.common.isActivatedEIP(4844)){let W=Bs("blob transactions are only valid with EIP4844 active",t,o,i);throw p(W)}if(H=t.common.param("blobGasPerBlob")*BigInt(i.numBlobs()),S+=H*i.maxFeePerBlobGas,P=e.block?.header.getBlobGasPrice()??Zs.getBlobGasPrice(),i.maxFeePerBlobGas<P){let W=Bs(`Transaction's maxFeePerBlobGas ${i.maxFeePerBlobGas}) is less than block blobGasPrice (${P}).`,t,o,i);throw p(W)}}if(y.balance<S)if(e.skipBalance===!0&&y.balance<S){let W=y.balance;y.balance=S,await t.evm.journal.putAccount(a,y),t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addBalanceChange(a.toString(),y.balance,t.evm.blockLevelAccessList.blockAccessIndex,W)}else{let W=Bs(`sender doesn't have enough funds to send tx. The max cost is: ${S} and the sender's account (${a}) only has: ${_}`,t,o,i);throw p(W)}if(e.skipNonce!==!0&&w!==i.nonce){let W=Bs(`the tx doesn't have the correct nonce. account has nonce of: ${w} tx has nonce of: ${i.nonce}`,t,o,i);throw p(W)}let T,U;if(i.supports(ot.EIP1559FeeMarket)){let W=o?.header.baseFeePerGas??Zs.baseFeePerGas;U=i.getEffectivePriorityFee(W),T=U+W}else if(T=i.gasPrice,t.common.isActivatedEIP(1559)){let W=o?.header.baseFeePerGas??Zs.baseFeePerGas;U=i.gasPrice-W}let O;Rr(i)&&(O=i.blobVersionedHashes);let L=i.gasLimit*T,F=H*P,pe=y.balance;y.balance-=L,y.balance-=F,e.skipBalance===!0&&y.balance<m&&(y.balance=m),await t.evm.journal.putAccount(a,y),t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addBalanceChange(a.toString(),y.balance,t.evm.blockLevelAccessList.blockAccessIndex,pe),y.nonce+=le,await t.evm.journal.putAccount(a,y),t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.addNonceChange(a.toString(),y.nonce,t.evm.blockLevelAccessList.blockAccessIndex),t.common.isActivatedEIP(8037)&&(t.evm.stateGasReservoir=u,t.evm.executionStateGasUsed=m,t.evm.eip2780PrepOog=!1,t.evm._stateGasSnapshots=[],t.evm.createdAccountStateGas=new Map,t.evm.createdAccountIntrinsicStateGas=new Map),await t.evm.journal.checkpoint();let Ee=m,A=!1,B=b;if(i.supports(ot.EIP7702EOACode)){let W=await oE(t,i,a,Ee,o,b);Ee=W.gasRefund,b=W.gasLimit,A=W.oog}let q=B-b;t.DEBUG&&Pt(`Update fromAccount (caller) balance (-> ${y.balance}))`);let Z;Ys&&(console.timeEnd(Sg),Z=performance.now());let{value:K,data:D,to:ee}=i;t.DEBUG&&Pt(`Running tx=${i.isSigned()?I(i.hash()):"unsigned"} with caller=${a} gasLimit=${b} to=${ee?.toString()??"none"} value=${K} data=${Xt(D)}`);let C;if(A)await t.evm.journal.revert(),t.common.isActivatedEIP(8037)&&(t.evm.stateGasReservoir=u,t.evm.executionStateGasUsed=m),C={execResult:{returnValue:new Uint8Array(0),executionGasUsed:b,exceptionError:new E(E.errorMessages.OUT_OF_GAS)}};else{try{C=await t.evm.runCall({block:o,gasPrice:T,caller:a,gasLimit:b,to:ee,value:K,data:D,blobVersionedHashes:O,accessWitness:n,skipNonceIncrement:!0})}catch(W){throw await t.evm.journal.revert(),W}t.evm.eip2780PrepOog===!0?(await t.evm.journal.revert(),t.common.isActivatedEIP(8037)&&(t.evm.stateGasReservoir=u,t.evm.executionStateGasUsed=m)):await t.evm.journal.commit()}if(t.common.isActivatedEIP(7864)&&r?.merge(n),Ys&&(console.log(`${iE}: ${performance.now()-Z}ms`),console.log("[ For execution details see table output ]"),console.time(Pg)),t.DEBUG&&Pt(`Update fromAccount (caller) nonce (-> ${y.nonce})`),t.DEBUG){let{executionGasUsed:W,exceptionError:oe,returnValue:ke}=C.execResult;Pt("-".repeat(100)),Pt(`Received tx execResult: [ executionGasUsed=${W} exceptionError=${oe!==void 0?`'${oe.error}'`:"none"} returnValue=${Xt(ke)} gasRefund=${C.gasRefund??0} ]`)}let k=m;t.common.isActivatedEIP(8037)&&C.execResult.exceptionError?.error===E.errorMessages.OUT_OF_GAS&&t.evm.eip7928CallPostTargetOog&&(t.evm.stateGasReservoir=m),t.evm.eip7928CallPostTargetOog=!1,t.evm.createTxTargetAlive=!1;let N=C.execResult.executionGasUsed+c;if(t.common.isActivatedEIP(8037)){let W=t.evm.executionStateGasUsed,oe=u-t.evm.stateGasReservoir;N=C.execResult.executionGasUsed+l+d+oe+q;let ke=d+W-k,Ce=ke>m?ke:m;C.txStateGas=Ce;let Oe=N-Ce;C.txRegularGas=Xn(Oe,f)}C.totalGasSpent=N,t.DEBUG&&Ql(`tx add baseFee ${c} to totalGasSpent (-> ${C.totalGasSpent})`),Rr(i)&&(C.blobGasUsed=H),Ee+=C.execResult.gasRefund??m,C.gasRefund=Ee;let V=t.common.param("maxRefundQuotient");if(Ee!==m){let W=C.totalGasSpent/V;Ee=Ee<W?Ee:W,C.totalGasSpent-=Ee,t.DEBUG&&Pt(`Subtract tx gasRefund (${Ee}) from totalGasSpent (-> ${C.totalGasSpent})`)}else t.DEBUG&&Pt("No tx gasRefund");t.common.isActivatedEIP(7623)&&C.totalGasSpent<f&&(t.DEBUG&&Ql(`tx floorCost ${f} is higher than to total execution gas spent (-> ${C.totalGasSpent}), setting floor as gas paid`),C.gasRefund=m,C.totalGasSpent=f),C.blockGasSpent=t.common.isActivatedEIP(7778)?Xn(N,f):C.totalGasSpent,C.amountSpent=C.totalGasSpent*T,y=await s.getAccount(a),y===void 0&&(y=new Ne);let J=C.totalGasSpent*T,X=L-J,te=y.balance;y.balance+=X,t.common.isActivatedEIP(7928)&&(t.evm.blockLevelAccessList.addBalanceChange(a.toString(),y.balance,t.evm.blockLevelAccessList.blockAccessIndex,te),t.evm.blockLevelAccessList.addNonceChange(a.toString(),y.nonce,t.evm.blockLevelAccessList.blockAccessIndex)),await t.evm.journal.putAccount(a,y),t.common.isActivatedEIP(7928)&&X>m&&t.evm.blockLevelAccessList.addBalanceChange(a.toString(),y.balance,t.evm.blockLevelAccessList.blockAccessIndex),t.DEBUG&&Pt(`Refunded txCostDiff (${X}) to fromAccount (caller) balance (-> ${y.balance})`),await fE(t,s,o,C,U),Ys&&(console.timeEnd(Pg),console.time(Cg)),await aE(t,C),C.bloom=uE(C.execResult.logs,t.common),t.DEBUG&&Pt(`Generated tx bloom with logs=${C.execResult.logs?.length}`),Ys&&(console.timeEnd(Cg),console.time(vg)),e.reportAccessList===!0&&t.common.isActivatedEIP(2930)&&(C.accessList=cE(t)),Ys&&(console.timeEnd(vg),console.time(Lg)),e.reportPreimages===!0&&t.evm.journal.preimages!==void 0&&(C.preimages=t.evm.journal.preimages),await t.evm.journal.cleanup(),s.originalStorageCache.clear(),Ys&&(console.timeEnd(Lg),console.time(Og));let ne=(e.blockGasUsed??o?.header.gasUsed??Zs.gasUsed)+C.totalGasSpent;C.receipt=await lE(t,i,C,ne,H,P),Ys&&console.timeEnd(Og),t.common.isActivatedEIP(7928)&&t.evm.blockLevelAccessList.cleanupNetZeroBalanceChanges();let Te={transaction:i,...C};return await t._emit("afterTx",Te),t.DEBUG&&Pt(`tx run finished hash=${e.tx.isSigned()?I(e.tx.hash()):"unsigned"} sender=${a}`),C}function uE(t,e){let s=new fn(void 0,e);if(t)for(let r=0;r<t.length;r++){let n=t[r];s.add(n[0]);let i=n[1];for(let o=0;o<i.length;o++)s.add(i[o])}return s}async function lE(t,e,s,r,n,i){let o={cumulativeBlockGasUsed:r,bitvector:s.bloom.bitvector,logs:s.execResult.logs??[]},a;return t.DEBUG&&Pt(`Generate tx receipt transactionType=${e.type} cumulativeBlockGasUsed=${r} bitvector=${Xt(o.bitvector)} (${o.bitvector.length} bytes) logs=${o.logs.length}`),e.supports(ot.EIP2718TypedTransaction)?Rr(e)?a={blobGasUsed:n,blobGasPrice:i,status:s.execResult.exceptionError?0:1,...o}:a={status:s.execResult.exceptionError?0:1,...o}:t.common.gteHardfork(v.Byzantium)?a={status:s.execResult.exceptionError!==void 0?0:1,...o}:a={stateRoot:await t.stateManager.getStateRoot(),...o},a}function Bs(t,e,s,r){let n=s??Zs,i="errorStr"in n?n.errorStr():"block",o="errorStr"in r?r.errorStr():"tx";return`${t} (${e.errorStr()} -> ${i} -> ${o})`}var Gg="6.14.4";function hE(t,e,s){let r=e.split("|").map(i=>i.trim());for(let i=0;i<r.length;i++)switch(e){case"any":return;case"bigint":case"boolean":case"number":case"string":if(typeof t===e)return}let n=new Error(`invalid value for type ${e}`);throw n.code="INVALID_ARGUMENT",n.argument=`value.${s}`,n.value=t,n}function Fe(t,e,s){for(let r in e){let n=e[r],i=s?s[r]:null;i&&hE(n,i,r),Object.defineProperty(t,r,{enumerable:!0,value:n,writable:!1})}}function vo(t,e){if(t==null)return"null";if(e==null&&(e=new Set),typeof t=="object"){if(e.has(t))return"[Circular]";e.add(t)}if(Array.isArray(t))return"[ "+t.map(s=>vo(s,e)).join(", ")+" ]";if(t instanceof Uint8Array){let s="0123456789abcdef",r="0x";for(let n=0;n<t.length;n++)r+=s[t[n]>>4],r+=s[t[n]&15];return r}if(typeof t=="object"&&typeof t.toJSON=="function")return vo(t.toJSON(),e);switch(typeof t){case"boolean":case"number":case"symbol":return t.toString();case"bigint":return BigInt(t).toString();case"string":return JSON.stringify(t);case"object":{let s=Object.keys(t);return s.sort(),"{ "+s.map(r=>`${vo(r,e)}: ${vo(t[r],e)}`).join(", ")+" }"}}return"[ COULD NOT SERIALIZE ]"}function vf(t,e){return t&&t.code===e}function Lf(t,e,s){let r=t;{let i=[];if(s){if("message"in s||"code"in s||"name"in s)throw new Error(`value will overwrite populated values: ${vo(s)}`);for(let o in s){if(o==="shortMessage")continue;let a=s[o];i.push(o+"="+vo(a))}}i.push(`code=${e}`),i.push(`version=${Gg}`),i.length&&(t+=" ("+i.join(", ")+")")}let n;switch(e){case"INVALID_ARGUMENT":n=new TypeError(t);break;case"NUMERIC_FAULT":case"BUFFER_OVERRUN":n=new RangeError(t);break;default:n=new Error(t)}return Fe(n,{code:e}),s&&Object.assign(n,s),n.shortMessage==null&&Fe(n,{shortMessage:r}),n}function We(t,e,s,r){if(!t)throw Lf(e,s,r)}function z(t,e,s,r){We(t,e,"INVALID_ARGUMENT",{argument:s,value:r})}function ka(t,e,s){s==null&&(s=""),s&&(s=": "+s),We(t>=e,"missing argument"+s,"MISSING_ARGUMENT",{count:t,expectedCount:e}),We(t<=e,"too many arguments"+s,"UNEXPECTED_ARGUMENT",{count:t,expectedCount:e})}var mE=["NFD","NFC","NFKD","NFKC"].reduce((t,e)=>{try{if("test".normalize(e)!=="test")throw new Error("bad");if(e==="NFD"&&"\xE9".normalize("NFD")!=="e\u0301")throw new Error("broken");t.push(e)}catch{}return t},[]);function th(t){We(mE.indexOf(t)>=0,"platform missing String.prototype.normalize","UNSUPPORTED_OPERATION",{operation:"String.prototype.normalize",info:{form:t}})}function vn(t,e,s){if(s==null&&(s=""),t!==e){let r=s,n="new";s&&(r+=".",n+=" "+s),We(!1,`private constructor; use ${r}from* methods`,"UNSUPPORTED_OPERATION",{operation:n})}}function Dg(t,e,s){if(t instanceof Uint8Array)return s?new Uint8Array(t):t;if(typeof t=="string"&&t.match(/^0x(?:[0-9a-f][0-9a-f])*$/i)){let r=new Uint8Array((t.length-2)/2),n=2;for(let i=0;i<r.length;i++)r[i]=parseInt(t.substring(n,n+2),16),n+=2;return r}z(!1,"invalid BytesLike value",e||"value",t)}function Ye(t,e){return Dg(t,e,!1)}function bt(t,e){return Dg(t,e,!0)}function gs(t,e){return!(typeof t!="string"||!t.match(/^0x[0-9A-Fa-f]*$/)||typeof e=="number"&&t.length!==2+2*e||e===!0&&t.length%2!==0)}function sh(t){return gs(t,!0)||t instanceof Uint8Array}var Ug="0123456789abcdef";function Pe(t){let e=Ye(t),s="0x";for(let r=0;r<e.length;r++){let n=e[r];s+=Ug[(n&240)>>4]+Ug[n&15]}return s}function Ct(t){return"0x"+t.map(e=>Pe(e).substring(2)).join("")}function Ln(t){return gs(t,!0)?(t.length-2)/2:Ye(t).length}function On(t,e,s){let r=Ye(t);return s!=null&&s>r.length&&We(!1,"cannot slice beyond data bounds","BUFFER_OVERRUN",{buffer:r,length:r.length,offset:s}),Pe(r.slice(e??0,s??r.length))}function Fg(t,e,s){let r=Ye(t);We(e>=r.length,"padding exceeds data length","BUFFER_OVERRUN",{buffer:new Uint8Array(r),length:e,offset:e+1});let n=new Uint8Array(e);return n.fill(0),s?n.set(r,e-r.length):n.set(r,0),Pe(n)}function Ii(t,e){return Fg(t,e,!0)}function rh(t,e){return Fg(t,e,!1)}var Of=BigInt(0),Js=BigInt(1),Lo=9007199254740991;function nh(t,e){let s=Sa(t,"value"),r=BigInt(ns(e,"width"));if(We(s>>r===Of,"overflow","NUMERIC_FAULT",{operation:"fromTwos",fault:"overflow",value:t}),s>>r-Js){let n=(Js<<r)-Js;return-((~s&n)+Js)}return s}function Ta(t,e){let s=vt(t,"value"),r=BigInt(ns(e,"width")),n=Js<<r-Js;if(s<Of){s=-s,We(s<=n,"too low","NUMERIC_FAULT",{operation:"toTwos",fault:"overflow",value:t});let i=(Js<<r)-Js;return(~s&i)+Js}else We(s<n,"too high","NUMERIC_FAULT",{operation:"toTwos",fault:"overflow",value:t});return s}function Nn(t,e){let s=Sa(t,"value"),r=BigInt(ns(e,"bits"));return s&(Js<<r)-Js}function vt(t,e){switch(typeof t){case"bigint":return t;case"number":return z(Number.isInteger(t),"underflow",e||"value",t),z(t>=-Lo&&t<=Lo,"overflow",e||"value",t),BigInt(t);case"string":try{if(t==="")throw new Error("empty string");return t[0]==="-"&&t[1]!=="-"?-BigInt(t.substring(1)):BigInt(t)}catch(s){z(!1,`invalid BigNumberish string: ${s.message}`,e||"value",t)}}z(!1,"invalid BigNumberish value",e||"value",t)}function Sa(t,e){let s=vt(t,e);return We(s>=Of,"unsigned value cannot be negative","NUMERIC_FAULT",{fault:"overflow",operation:"getUint",value:t}),s}var Mg="0123456789abcdef";function Nf(t){if(t instanceof Uint8Array){let e="0x0";for(let s of t)e+=Mg[s>>4],e+=Mg[s&15];return BigInt(e)}return vt(t)}function ns(t,e){switch(typeof t){case"bigint":return z(t>=-Lo&&t<=Lo,"overflow",e||"value",t),Number(t);case"number":return z(Number.isInteger(t),"underflow",e||"value",t),z(t>=-Lo&&t<=Lo,"overflow",e||"value",t),t;case"string":try{if(t==="")throw new Error("empty string");return ns(BigInt(t),e)}catch(s){z(!1,`invalid numeric string: ${s.message}`,e||"value",t)}}z(!1,"invalid numeric value",e||"value",t)}function ih(t){return ns(Nf(t))}function Fs(t,e){let r=Sa(t,"value").toString(16);if(e==null)r.length%2&&(r="0"+r);else{let n=ns(e,"width");for(We(n*2>=r.length,`value exceeds width (${n} bytes)`,"NUMERIC_FAULT",{operation:"toBeHex",fault:"overflow",value:t});r.length<n*2;)r="0"+r}return"0x"+r}function Oo(t){let e=Sa(t,"value");if(e===Of)return new Uint8Array([]);let s=e.toString(16);s.length%2&&(s="0"+s);let r=new Uint8Array(s.length/2);for(let n=0;n<r.length;n++){let i=n*2;r[n]=parseInt(s.substring(i,i+2),16)}return r}function oh(t){let e=Pe(sh(t)?t:Oo(t)).substring(2);for(;e.startsWith("0");)e=e.substring(1);return e===""&&(e="0"),"0x"+e}function pE(t,e,s,r,n){z(!1,`invalid codepoint at offset ${e}; ${t}`,"bytes",s)}function Hg(t,e,s,r,n){if(t==="BAD_PREFIX"||t==="UNEXPECTED_CONTINUE"){let i=0;for(let o=e+1;o<s.length&&s[o]>>6===2;o++)i++;return i}return t==="OVERRUN"?s.length-e-1:0}function gE(t,e,s,r,n){return t==="OVERLONG"?(z(typeof n=="number","invalid bad code point for replacement","badCodepoint",n),r.push(n),0):(r.push(65533),Hg(t,e,s,r,n))}var $g=Object.freeze({error:pE,ignore:Hg,replace:gE});function bE(t,e){e==null&&(e=$g.error);let s=Ye(t,"bytes"),r=[],n=0;for(;n<s.length;){let i=s[n++];if(i>>7===0){r.push(i);continue}let o=null,a=null;if((i&224)===192)o=1,a=127;else if((i&240)===224)o=2,a=2047;else if((i&248)===240)o=3,a=65535;else{(i&192)===128?n+=e("UNEXPECTED_CONTINUE",n-1,s,r):n+=e("BAD_PREFIX",n-1,s,r);continue}if(n-1+o>=s.length){n+=e("OVERRUN",n-1,s,r);continue}let c=i&(1<<8-o-1)-1;for(let f=0;f<o;f++){let u=s[n];if((u&192)!=128){n+=e("MISSING_CONTINUE",n,s,r),c=null;break}c=c<<6|u&63,n++}if(c!==null){if(c>1114111){n+=e("OUT_OF_RANGE",n-1-o,s,r,c);continue}if(c>=55296&&c<=57343){n+=e("UTF16_SURROGATE",n-1-o,s,r,c);continue}if(c<=a){n+=e("OVERLONG",n-1-o,s,r,c);continue}r.push(c)}}return r}function Pa(t,e){z(typeof t=="string","invalid string value","str",t),e!=null&&(th(e),t=t.normalize(e));let s=[];for(let r=0;r<t.length;r++){let n=t.charCodeAt(r);if(n<128)s.push(n);else if(n<2048)s.push(n>>6|192),s.push(n&63|128);else if((n&64512)==55296){r++;let i=t.charCodeAt(r);z(r<t.length&&(i&64512)===56320,"invalid surrogate pair","str",t);let o=65536+((n&1023)<<10)+(i&1023);s.push(o>>18|240),s.push(o>>12&63|128),s.push(o>>6&63|128),s.push(o&63|128)}else s.push(n>>12|224),s.push(n>>6&63|128),s.push(n&63|128)}return new Uint8Array(s)}function yE(t){return t.map(e=>e<=65535?String.fromCharCode(e):(e-=65536,String.fromCharCode((e>>10&1023)+55296,(e&1023)+56320))).join("")}function ah(t,e){return yE(bE(t,e))}var Dt=32,ch=new Uint8Array(Dt),xE=["then"],Rf={},qg=new WeakMap;function Bi(t){return qg.get(t)}function Vg(t,e){qg.set(t,e)}function Ca(t,e){let s=new Error(`deferred error during ABI decoding triggered accessing ${t}`);throw s.error=e,s}function fh(t,e,s){return t.indexOf(null)>=0?e.map((r,n)=>r instanceof Er?fh(Bi(r),r,s):r):t.reduce((r,n,i)=>{let o=e.getValue(n);return n in r||(s&&o instanceof Er&&(o=fh(Bi(o),o,s)),r[n]=o),r},{})}var Er=class t extends Array{#e;constructor(...e){let s=e[0],r=e[1],n=(e[2]||[]).slice(),i=!0;s!==Rf&&(r=e,n=[],i=!1),super(r.length),r.forEach((c,f)=>{this[f]=c});let o=n.reduce((c,f)=>(typeof f=="string"&&c.set(f,(c.get(f)||0)+1),c),new Map);if(Vg(this,Object.freeze(r.map((c,f)=>{let u=n[f];return u!=null&&o.get(u)===1?u:null}))),this.#e=[],this.#e==null&&this.#e,!i)return;Object.freeze(this);let a=new Proxy(this,{get:(c,f,u)=>{if(typeof f=="string"){if(f.match(/^[0-9]+$/)){let d=ns(f,"%index");if(d<0||d>=this.length)throw new RangeError("out of result range");let h=c[d];return h instanceof Error&&Ca(`index ${d}`,h),h}if(xE.indexOf(f)>=0)return Reflect.get(c,f,u);let l=c[f];if(l instanceof Function)return function(...d){return l.apply(this===u?c:this,d)};if(!(f in c))return c.getValue.apply(this===u?c:this,[f])}return Reflect.get(c,f,u)}});return Vg(a,Bi(this)),a}toArray(e){let s=[];return this.forEach((r,n)=>{r instanceof Error&&Ca(`index ${n}`,r),e&&r instanceof t&&(r=r.toArray(e)),s.push(r)}),s}toObject(e){let s=Bi(this);return s.reduce((r,n,i)=>(We(n!=null,`value at index ${i} unnamed`,"UNSUPPORTED_OPERATION",{operation:"toObject()"}),fh(s,this,e)),{})}slice(e,s){e==null&&(e=0),e<0&&(e+=this.length,e<0&&(e=0)),s==null&&(s=this.length),s<0&&(s+=this.length,s<0&&(s=0)),s>this.length&&(s=this.length);let r=Bi(this),n=[],i=[];for(let o=e;o<s;o++)n.push(this[o]),i.push(r[o]);return new t(Rf,n,i)}filter(e,s){let r=Bi(this),n=[],i=[];for(let o=0;o<this.length;o++){let a=this[o];a instanceof Error&&Ca(`index ${o}`,a),e.call(s,a,o,this)&&(n.push(a),i.push(r[o]))}return new t(Rf,n,i)}map(e,s){let r=[];for(let n=0;n<this.length;n++){let i=this[n];i instanceof Error&&Ca(`index ${n}`,i),r.push(e.call(s,i,n,this))}return r}getValue(e){let s=Bi(this).indexOf(e);if(s===-1)return;let r=this[s];return r instanceof Error&&Ca(`property ${JSON.stringify(e)}`,r.error),r}static fromItems(e,s){return new t(Rf,e,s)}};function zg(t){let e=Oo(t);return We(e.length<=Dt,"value out-of-bounds","BUFFER_OVERRUN",{buffer:e,length:Dt,offset:e.length}),e.length!==Dt&&(e=bt(Ct([ch.slice(e.length%Dt),e]))),e}var It=class{name;type;localName;dynamic;constructor(e,s,r,n){Fe(this,{name:e,type:s,localName:r,dynamic:n},{name:"string",type:"string",localName:"string",dynamic:"boolean"})}_throwError(e,s){z(!1,e,this.localName,s)}},ki=class{#e;#t;constructor(){this.#e=[],this.#t=0}get data(){return Ct(this.#e)}get length(){return this.#t}#r(e){return this.#e.push(e),this.#t+=e.length,e.length}appendWriter(e){return this.#r(bt(e.data))}writeBytes(e){let s=bt(e),r=s.length%Dt;return r&&(s=bt(Ct([s,ch.slice(r)]))),this.#r(s)}writeValue(e){return this.#r(zg(e))}writeUpdatableValue(){let e=this.#e.length;return this.#e.push(ch),this.#t+=Dt,s=>{this.#e[e]=zg(s)}}},Gf=class t{allowLoose;#e;#t;#r;#n;#u;constructor(e,s,r){Fe(this,{allowLoose:!!s}),this.#e=bt(e),this.#r=0,this.#n=null,this.#u=r??1024,this.#t=0}get data(){return Pe(this.#e)}get dataLength(){return this.#e.length}get consumed(){return this.#t}get bytes(){return new Uint8Array(this.#e)}#p(e){if(this.#n)return this.#n.#p(e);this.#r+=e,We(this.#u<1||this.#r<=this.#u*this.dataLength,`compressed ABI data exceeds inflation ratio of ${this.#u} ( see: https://github.com/ethers-io/ethers.js/issues/4537 )`,"BUFFER_OVERRUN",{buffer:bt(this.#e),offset:this.#t,length:e,info:{bytesRead:this.#r,dataLength:this.dataLength}})}#a(e,s,r){let n=Math.ceil(s/Dt)*Dt;return this.#t+n>this.#e.length&&(this.allowLoose&&r&&this.#t+s<=this.#e.length?n=s:We(!1,"data out-of-bounds","BUFFER_OVERRUN",{buffer:bt(this.#e),length:this.#e.length,offset:this.#t+n})),this.#e.slice(this.#t,this.#t+n)}subReader(e){let s=new t(this.#e.slice(this.#t+e),this.allowLoose,this.#u);return s.#n=this,s}readBytes(e,s){let r=this.#a(0,e,!!s);return this.#p(e),this.#t+=r.length,r.slice(0,e)}readValue(){return Nf(this.readBytes(Dt))}readIndex(){return ih(this.readBytes(Dt))}};function va(t){if(!Number.isSafeInteger(t)||t<0)throw new Error(`Wrong positive integer: ${t}`)}function La(t,...e){if(!(t instanceof Uint8Array))throw new Error("Expected Uint8Array");if(e.length>0&&!e.includes(t.length))throw new Error(`Expected Uint8Array of length ${e}, not of length=${t.length}`)}function Kg(t){if(typeof t!="function"||typeof t.create!="function")throw new Error("Hash should be wrapped by utils.wrapConstructor");va(t.outputLen),va(t.blockLen)}function Vr(t,e=!0){if(t.destroyed)throw new Error("Hash instance has been destroyed");if(e&&t.finished)throw new Error("Hash#digest() has already been called")}function Uf(t,e){La(t);let s=e.outputLen;if(t.length<s)throw new Error(`digestInto() expects output buffer of length at least ${s}`)}var Df=typeof globalThis=="object"&&"crypto"in globalThis?globalThis.crypto:void 0;/*! noble-hashes - MIT License (c) 2022 Paul Miller (paulmillr.com) */var jg=t=>t instanceof Uint8Array;var Wg=t=>new Uint32Array(t.buffer,t.byteOffset,Math.floor(t.byteLength/4)),Ff=t=>new DataView(t.buffer,t.byteOffset,t.byteLength),Xs=(t,e)=>t<<32-e|t>>>e,wE=new Uint8Array(new Uint32Array([287454020]).buffer)[0]===68;if(!wE)throw new Error("Non little-endian hardware is not supported");function EE(t){if(typeof t!="string")throw new Error(`utf8ToBytes expected string, got ${typeof t}`);return new Uint8Array(new TextEncoder().encode(t))}function Gn(t){if(typeof t=="string"&&(t=EE(t)),!jg(t))throw new Error(`expected Uint8Array, got ${typeof t}`);return t}function Yg(...t){let e=new Uint8Array(t.reduce((r,n)=>r+n.length,0)),s=0;return t.forEach(r=>{if(!jg(r))throw new Error("Uint8Array expected");e.set(r,s),s+=r.length}),e}var Rn=class{clone(){return this._cloneInto()}},LG={}.toString;function Mf(t){let e=r=>t().update(Gn(r)).digest(),s=t();return e.outputLen=s.outputLen,e.blockLen=s.blockLen,e.create=()=>t(),e}function Zg(t){let e=(r,n)=>t(n).update(Gn(r)).digest(),s=t({});return e.outputLen=s.outputLen,e.blockLen=s.blockLen,e.create=r=>t(r),e}function Jg(t=32){if(Df&&typeof Df.getRandomValues=="function")return Df.getRandomValues(new Uint8Array(t));throw new Error("crypto.getRandomValues must be defined")}var Hf=class extends Rn{constructor(e,s){super(),this.finished=!1,this.destroyed=!1,Kg(e);let r=Gn(s);if(this.iHash=e.create(),typeof this.iHash.update!="function")throw new Error("Expected instance of class which extends utils.Hash");this.blockLen=this.iHash.blockLen,this.outputLen=this.iHash.outputLen;let n=this.blockLen,i=new Uint8Array(n);i.set(r.length>n?e.create().update(r).digest():r);for(let o=0;o<i.length;o++)i[o]^=54;this.iHash.update(i),this.oHash=e.create();for(let o=0;o<i.length;o++)i[o]^=106;this.oHash.update(i),i.fill(0)}update(e){return Vr(this),this.iHash.update(e),this}digestInto(e){Vr(this),La(e,this.outputLen),this.finished=!0,this.iHash.digestInto(e),this.oHash.update(e),this.oHash.digestInto(e),this.destroy()}digest(){let e=new Uint8Array(this.oHash.outputLen);return this.digestInto(e),e}_cloneInto(e){e||(e=Object.create(Object.getPrototypeOf(this),{}));let{oHash:s,iHash:r,finished:n,destroyed:i,blockLen:o,outputLen:a}=this;return e=e,e.finished=n,e.destroyed=i,e.blockLen=o,e.outputLen=a,e.oHash=s._cloneInto(e.oHash),e.iHash=r._cloneInto(e.iHash),e}destroy(){this.destroyed=!0,this.oHash.destroy(),this.iHash.destroy()}},dh=(t,e,s)=>new Hf(t,e).update(s).digest();dh.create=(t,e)=>new Hf(t,e);function _E(t,e,s,r){if(typeof t.setBigUint64=="function")return t.setBigUint64(e,s,r);let n=BigInt(32),i=BigInt(4294967295),o=Number(s>>n&i),a=Number(s&i),c=r?4:0,f=r?0:4;t.setUint32(e+c,o,r),t.setUint32(e+f,a,r)}var $f=class extends Rn{constructor(e,s,r,n){super(),this.blockLen=e,this.outputLen=s,this.padOffset=r,this.isLE=n,this.finished=!1,this.length=0,this.pos=0,this.destroyed=!1,this.buffer=new Uint8Array(e),this.view=Ff(this.buffer)}update(e){Vr(this);let{view:s,buffer:r,blockLen:n}=this;e=Gn(e);let i=e.length;for(let o=0;o<i;){let a=Math.min(n-this.pos,i-o);if(a===n){let c=Ff(e);for(;n<=i-o;o+=n)this.process(c,o);continue}r.set(e.subarray(o,o+a),this.pos),this.pos+=a,o+=a,this.pos===n&&(this.process(s,0),this.pos=0)}return this.length+=e.length,this.roundClean(),this}digestInto(e){Vr(this),Uf(e,this),this.finished=!0;let{buffer:s,view:r,blockLen:n,isLE:i}=this,{pos:o}=this;s[o++]=128,this.buffer.subarray(o).fill(0),this.padOffset>n-o&&(this.process(r,0),o=0);for(let l=o;l<n;l++)s[l]=0;_E(r,n-8,BigInt(this.length*8),i),this.process(r,0);let a=Ff(e),c=this.outputLen;if(c%4)throw new Error("_sha2: outputLen should be aligned to 32bit");let f=c/4,u=this.get();if(f>u.length)throw new Error("_sha2: outputLen bigger than state");for(let l=0;l<f;l++)a.setUint32(4*l,u[l],i)}digest(){let{buffer:e,outputLen:s}=this;this.digestInto(e);let r=e.slice(0,s);return this.destroy(),r}_cloneInto(e){e||(e=new this.constructor),e.set(...this.get());let{blockLen:s,buffer:r,length:n,finished:i,destroyed:o,pos:a}=this;return e.length=n,e.pos=a,e.finished=i,e.destroyed=o,n%s&&e.buffer.set(r),e}};var AE=(t,e,s)=>t&e^~t&s,IE=(t,e,s)=>t&e^t&s^e&s,BE=new Uint32Array([1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,2361852424,2428436474,2756734187,3204031479,3329325298]),Un=new Uint32Array([1779033703,3144134277,1013904242,2773480762,1359893119,2600822924,528734635,1541459225]),Dn=new Uint32Array(64),uh=class extends $f{constructor(){super(64,32,8,!1),this.A=Un[0]|0,this.B=Un[1]|0,this.C=Un[2]|0,this.D=Un[3]|0,this.E=Un[4]|0,this.F=Un[5]|0,this.G=Un[6]|0,this.H=Un[7]|0}get(){let{A:e,B:s,C:r,D:n,E:i,F:o,G:a,H:c}=this;return[e,s,r,n,i,o,a,c]}set(e,s,r,n,i,o,a,c){this.A=e|0,this.B=s|0,this.C=r|0,this.D=n|0,this.E=i|0,this.F=o|0,this.G=a|0,this.H=c|0}process(e,s){for(let l=0;l<16;l++,s+=4)Dn[l]=e.getUint32(s,!1);for(let l=16;l<64;l++){let d=Dn[l-15],h=Dn[l-2],b=Xs(d,7)^Xs(d,18)^d>>>3,g=Xs(h,17)^Xs(h,19)^h>>>10;Dn[l]=g+Dn[l-7]+b+Dn[l-16]|0}let{A:r,B:n,C:i,D:o,E:a,F:c,G:f,H:u}=this;for(let l=0;l<64;l++){let d=Xs(a,6)^Xs(a,11)^Xs(a,25),h=u+d+AE(a,c,f)+BE[l]+Dn[l]|0,g=(Xs(r,2)^Xs(r,13)^Xs(r,22))+IE(r,n,i)|0;u=f,f=c,c=a,a=o+h|0,o=i,i=n,n=r,r=h+g|0}r=r+this.A|0,n=n+this.B|0,i=i+this.C|0,o=o+this.D|0,a=a+this.E|0,c=c+this.F|0,f=f+this.G|0,u=u+this.H|0,this.set(r,n,i,o,a,c,f,u)}roundClean(){Dn.fill(0)}destroy(){this.set(0,0,0,0,0,0,0,0),this.buffer.fill(0)}};var Xg=Mf(()=>new uh);var Vf=BigInt(4294967295),Qg=BigInt(32);function kE(t,e=!1){return e?{h:Number(t&Vf),l:Number(t>>Qg&Vf)}:{h:Number(t>>Qg&Vf)|0,l:Number(t&Vf)|0}}function eb(t,e=!1){let s=new Uint32Array(t.length),r=new Uint32Array(t.length);for(let n=0;n<t.length;n++){let{h:i,l:o}=kE(t[n],e);[s[n],r[n]]=[i,o]}return[s,r]}var tb=(t,e,s)=>t<<s|e>>>32-s,sb=(t,e,s)=>e<<s|t>>>32-s,rb=(t,e,s)=>e<<s-32|t>>>64-s,nb=(t,e,s)=>t<<s-32|e>>>64-s;var[ab,cb,fb]=[[],[],[]],TE=BigInt(0),Oa=BigInt(1),SE=BigInt(2),PE=BigInt(7),CE=BigInt(256),vE=BigInt(113);for(let t=0,e=Oa,s=1,r=0;t<24;t++){[s,r]=[r,(2*s+3*r)%5],ab.push(2*(5*r+s)),cb.push((t+1)*(t+2)/2%64);let n=TE;for(let i=0;i<7;i++)e=(e<<Oa^(e>>PE)*vE)%CE,e&SE&&(n^=Oa<<(Oa<<BigInt(i))-Oa);fb.push(n)}var[LE,OE]=eb(fb,!0),ib=(t,e,s)=>s>32?rb(t,e,s):tb(t,e,s),ob=(t,e,s)=>s>32?nb(t,e,s):sb(t,e,s);function NE(t,e=24){let s=new Uint32Array(10);for(let r=24-e;r<24;r++){for(let o=0;o<10;o++)s[o]=t[o]^t[o+10]^t[o+20]^t[o+30]^t[o+40];for(let o=0;o<10;o+=2){let a=(o+8)%10,c=(o+2)%10,f=s[c],u=s[c+1],l=ib(f,u,1)^s[a],d=ob(f,u,1)^s[a+1];for(let h=0;h<50;h+=10)t[o+h]^=l,t[o+h+1]^=d}let n=t[2],i=t[3];for(let o=0;o<24;o++){let a=cb[o],c=ib(n,i,a),f=ob(n,i,a),u=ab[o];n=t[u],i=t[u+1],t[u]=c,t[u+1]=f}for(let o=0;o<50;o+=10){for(let a=0;a<10;a++)s[a]=t[o+a];for(let a=0;a<10;a++)t[o+a]^=~s[(a+2)%10]&s[(a+4)%10]}t[0]^=LE[r],t[1]^=OE[r]}s.fill(0)}var zf=class t extends Rn{constructor(e,s,r,n=!1,i=24){if(super(),this.blockLen=e,this.suffix=s,this.outputLen=r,this.enableXOF=n,this.rounds=i,this.pos=0,this.posOut=0,this.finished=!1,this.destroyed=!1,va(r),0>=this.blockLen||this.blockLen>=200)throw new Error("Sha3 supports only keccak-f1600 function");this.state=new Uint8Array(200),this.state32=Wg(this.state)}keccak(){NE(this.state32,this.rounds),this.posOut=0,this.pos=0}update(e){Vr(this);let{blockLen:s,state:r}=this;e=Gn(e);let n=e.length;for(let i=0;i<n;){let o=Math.min(s-this.pos,n-i);for(let a=0;a<o;a++)r[this.pos++]^=e[i++];this.pos===s&&this.keccak()}return this}finish(){if(this.finished)return;this.finished=!0;let{state:e,suffix:s,pos:r,blockLen:n}=this;e[r]^=s,(s&128)!==0&&r===n-1&&this.keccak(),e[n-1]^=128,this.keccak()}writeInto(e){Vr(this,!1),La(e),this.finish();let s=this.state,{blockLen:r}=this;for(let n=0,i=e.length;n<i;){this.posOut>=r&&this.keccak();let o=Math.min(r-this.posOut,i-n);e.set(s.subarray(this.posOut,this.posOut+o),n),this.posOut+=o,n+=o}return e}xofInto(e){if(!this.enableXOF)throw new Error("XOF is not possible for this instance");return this.writeInto(e)}xof(e){return va(e),this.xofInto(new Uint8Array(e))}digestInto(e){if(Uf(e,this),this.finished)throw new Error("digest() was already called");return this.writeInto(e),this.destroy(),e}digest(){return this.digestInto(new Uint8Array(this.outputLen))}destroy(){this.destroyed=!0,this.state.fill(0)}_cloneInto(e){let{blockLen:s,suffix:r,outputLen:n,rounds:i,enableXOF:o}=this;return e||(e=new t(s,r,n,o,i)),e.state32.set(this.state32),e.pos=this.pos,e.posOut=this.posOut,e.finished=this.finished,e.rounds=i,e.suffix=r,e.outputLen=n,e.enableXOF=o,e.destroyed=this.destroyed,e}},Fn=(t,e,s)=>Mf(()=>new zf(e,t,s)),jG=Fn(6,144,224/8),WG=Fn(6,136,256/8),YG=Fn(6,104,384/8),ZG=Fn(6,72,512/8),JG=Fn(1,144,224/8),db=Fn(1,136,256/8),XG=Fn(1,104,384/8),QG=Fn(1,72,512/8),ub=(t,e,s)=>Zg((r={})=>new zf(e,t,r.dkLen===void 0?s:r.dkLen,!0)),eU=ub(31,168,128/8),tU=ub(31,136,256/8);var lb=!1,hb=function(t){return db(t)},mb=hb;function at(t){let e=Ye(t,"data");return Pe(mb(e))}at._=hb;at.lock=function(){lb=!0};at.register=function(t){if(lb)throw new TypeError("keccak256 is locked");mb=t};Object.freeze(at);var ph={};vh(ph,{bitGet:()=>HE,bitLen:()=>ME,bitMask:()=>Na,bitSet:()=>$E,bytesToHex:()=>Ti,bytesToNumberBE:()=>zr,bytesToNumberLE:()=>jf,concatBytes:()=>No,createHmacDrbg:()=>mh,ensureBytes:()=>ks,equalBytes:()=>DE,hexToBytes:()=>Si,hexToNumber:()=>hh,numberToBytesBE:()=>Mn,numberToBytesLE:()=>Wf,numberToHexUnpadded:()=>bb,numberToVarBytesBE:()=>UE,utf8ToBytes:()=>FE,validateObject:()=>Hn});/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var gb=BigInt(0),qf=BigInt(1),RE=BigInt(2),Kf=t=>t instanceof Uint8Array,GE=Array.from({length:256},(t,e)=>e.toString(16).padStart(2,"0"));function Ti(t){if(!Kf(t))throw new Error("Uint8Array expected");let e="";for(let s=0;s<t.length;s++)e+=GE[t[s]];return e}function bb(t){let e=t.toString(16);return e.length&1?`0${e}`:e}function hh(t){if(typeof t!="string")throw new Error("hex string expected, got "+typeof t);return BigInt(t===""?"0":`0x${t}`)}function Si(t){if(typeof t!="string")throw new Error("hex string expected, got "+typeof t);let e=t.length;if(e%2)throw new Error("padded hex string expected, got unpadded hex of length "+e);let s=new Uint8Array(e/2);for(let r=0;r<s.length;r++){let n=r*2,i=t.slice(n,n+2),o=Number.parseInt(i,16);if(Number.isNaN(o)||o<0)throw new Error("Invalid byte sequence");s[r]=o}return s}function zr(t){return hh(Ti(t))}function jf(t){if(!Kf(t))throw new Error("Uint8Array expected");return hh(Ti(Uint8Array.from(t).reverse()))}function Mn(t,e){return Si(t.toString(16).padStart(e*2,"0"))}function Wf(t,e){return Mn(t,e).reverse()}function UE(t){return Si(bb(t))}function ks(t,e,s){let r;if(typeof e=="string")try{r=Si(e)}catch(i){throw new Error(`${t} must be valid hex string, got "${e}". Cause: ${i}`)}else if(Kf(e))r=Uint8Array.from(e);else throw new Error(`${t} must be hex string or Uint8Array`);let n=r.length;if(typeof s=="number"&&n!==s)throw new Error(`${t} expected ${s} bytes, got ${n}`);return r}function No(...t){let e=new Uint8Array(t.reduce((r,n)=>r+n.length,0)),s=0;return t.forEach(r=>{if(!Kf(r))throw new Error("Uint8Array expected");e.set(r,s),s+=r.length}),e}function DE(t,e){if(t.length!==e.length)return!1;for(let s=0;s<t.length;s++)if(t[s]!==e[s])return!1;return!0}function FE(t){if(typeof t!="string")throw new Error(`utf8ToBytes expected string, got ${typeof t}`);return new Uint8Array(new TextEncoder().encode(t))}function ME(t){let e;for(e=0;t>gb;t>>=qf,e+=1);return e}function HE(t,e){return t>>BigInt(e)&qf}var $E=(t,e,s)=>t|(s?qf:gb)<<BigInt(e),Na=t=>(RE<<BigInt(t-1))-qf,lh=t=>new Uint8Array(t),pb=t=>Uint8Array.from(t);function mh(t,e,s){if(typeof t!="number"||t<2)throw new Error("hashLen must be a number");if(typeof e!="number"||e<2)throw new Error("qByteLen must be a number");if(typeof s!="function")throw new Error("hmacFn must be a function");let r=lh(t),n=lh(t),i=0,o=()=>{r.fill(1),n.fill(0),i=0},a=(...l)=>s(n,r,...l),c=(l=lh())=>{n=a(pb([0]),l),r=a(),l.length!==0&&(n=a(pb([1]),l),r=a())},f=()=>{if(i++>=1e3)throw new Error("drbg: tried 1000 values");let l=0,d=[];for(;l<e;){r=a();let h=r.slice();d.push(h),l+=r.length}return No(...d)};return(l,d)=>{o(),c(l);let h;for(;!(h=d(f()));)c();return o(),h}}var VE={bigint:t=>typeof t=="bigint",function:t=>typeof t=="function",boolean:t=>typeof t=="boolean",string:t=>typeof t=="string",stringOrUint8Array:t=>typeof t=="string"||t instanceof Uint8Array,isSafeInteger:t=>Number.isSafeInteger(t),array:t=>Array.isArray(t),field:(t,e)=>e.Fp.isValid(t),hash:t=>typeof t=="function"&&Number.isSafeInteger(t.outputLen)};function Hn(t,e,s={}){let r=(n,i,o)=>{let a=VE[i];if(typeof a!="function")throw new Error(`Invalid validator "${i}", expected function`);let c=t[n];if(!(o&&c===void 0)&&!a(c,t))throw new Error(`Invalid param ${String(n)}=${c} (${typeof c}), expected ${i}`)};for(let[n,i]of Object.entries(e))r(n,i,!1);for(let[n,i]of Object.entries(s))r(n,i,!0);return t}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var Lt=BigInt(0),gt=BigInt(1),Pi=BigInt(2),zE=BigInt(3),gh=BigInt(4),yb=BigInt(5),xb=BigInt(8),qE=BigInt(9),KE=BigInt(16);function Wt(t,e){let s=t%e;return s>=Lt?s:e+s}function jE(t,e,s){if(s<=Lt||e<Lt)throw new Error("Expected power/modulo > 0");if(s===gt)return Lt;let r=gt;for(;e>Lt;)e&gt&&(r=r*t%s),t=t*t%s,e>>=gt;return r}function Ts(t,e,s){let r=t;for(;e-- >Lt;)r*=r,r%=s;return r}function Yf(t,e){if(t===Lt||e<=Lt)throw new Error(`invert: expected positive integers, got n=${t} mod=${e}`);let s=Wt(t,e),r=e,n=Lt,i=gt,o=gt,a=Lt;for(;s!==Lt;){let f=r/s,u=r%s,l=n-o*f,d=i-a*f;r=s,s=u,n=o,i=a,o=l,a=d}if(r!==gt)throw new Error("invert: does not exist");return Wt(n,e)}function WE(t){let e=(t-gt)/Pi,s,r,n;for(s=t-gt,r=0;s%Pi===Lt;s/=Pi,r++);for(n=Pi;n<t&&jE(n,e,t)!==t-gt;n++);if(r===1){let o=(t+gt)/gh;return function(c,f){let u=c.pow(f,o);if(!c.eql(c.sqr(u),f))throw new Error("Cannot find square root");return u}}let i=(s+gt)/Pi;return function(a,c){if(a.pow(c,e)===a.neg(a.ONE))throw new Error("Cannot find square root");let f=r,u=a.pow(a.mul(a.ONE,n),s),l=a.pow(c,i),d=a.pow(c,s);for(;!a.eql(d,a.ONE);){if(a.eql(d,a.ZERO))return a.ZERO;let h=1;for(let g=a.sqr(d);h<f&&!a.eql(g,a.ONE);h++)g=a.sqr(g);let b=a.pow(u,gt<<BigInt(f-h-1));u=a.sqr(b),l=a.mul(l,b),d=a.mul(d,u),f=h}return l}}function YE(t){if(t%gh===zE){let e=(t+gt)/gh;return function(r,n){let i=r.pow(n,e);if(!r.eql(r.sqr(i),n))throw new Error("Cannot find square root");return i}}if(t%xb===yb){let e=(t-yb)/xb;return function(r,n){let i=r.mul(n,Pi),o=r.pow(i,e),a=r.mul(n,o),c=r.mul(r.mul(a,Pi),o),f=r.mul(a,r.sub(c,r.ONE));if(!r.eql(r.sqr(f),n))throw new Error("Cannot find square root");return f}}return t%KE,WE(t)}var ZE=["create","isValid","is0","neg","inv","sqrt","sqr","eql","add","sub","mul","pow","div","addN","subN","mulN","sqrN"];function bh(t){let e={ORDER:"bigint",MASK:"bigint",BYTES:"isSafeInteger",BITS:"isSafeInteger"},s=ZE.reduce((r,n)=>(r[n]="function",r),e);return Hn(t,s)}function JE(t,e,s){if(s<Lt)throw new Error("Expected power > 0");if(s===Lt)return t.ONE;if(s===gt)return e;let r=t.ONE,n=e;for(;s>Lt;)s&gt&&(r=t.mul(r,n)),n=t.sqr(n),s>>=gt;return r}function XE(t,e){let s=new Array(e.length),r=e.reduce((i,o,a)=>t.is0(o)?i:(s[a]=i,t.mul(i,o)),t.ONE),n=t.inv(r);return e.reduceRight((i,o,a)=>t.is0(o)?i:(s[a]=t.mul(i,s[a]),t.mul(i,o)),n),s}function yh(t,e){let s=e!==void 0?e:t.toString(2).length,r=Math.ceil(s/8);return{nBitLength:s,nByteLength:r}}function wb(t,e,s=!1,r={}){if(t<=Lt)throw new Error(`Expected Field ORDER > 0, got ${t}`);let{nBitLength:n,nByteLength:i}=yh(t,e);if(i>2048)throw new Error("Field lengths over 2048 bytes are not supported");let o=YE(t),a=Object.freeze({ORDER:t,BITS:n,BYTES:i,MASK:Na(n),ZERO:Lt,ONE:gt,create:c=>Wt(c,t),isValid:c=>{if(typeof c!="bigint")throw new Error(`Invalid field element: expected bigint, got ${typeof c}`);return Lt<=c&&c<t},is0:c=>c===Lt,isOdd:c=>(c&gt)===gt,neg:c=>Wt(-c,t),eql:(c,f)=>c===f,sqr:c=>Wt(c*c,t),add:(c,f)=>Wt(c+f,t),sub:(c,f)=>Wt(c-f,t),mul:(c,f)=>Wt(c*f,t),pow:(c,f)=>JE(a,c,f),div:(c,f)=>Wt(c*Yf(f,t),t),sqrN:c=>c*c,addN:(c,f)=>c+f,subN:(c,f)=>c-f,mulN:(c,f)=>c*f,inv:c=>Yf(c,t),sqrt:r.sqrt||(c=>o(a,c)),invertBatch:c=>XE(a,c),cmov:(c,f,u)=>u?f:c,toBytes:c=>s?Wf(c,i):Mn(c,i),fromBytes:c=>{if(c.length!==i)throw new Error(`Fp.fromBytes: expected ${i}, got ${c.length}`);return s?jf(c):zr(c)}});return Object.freeze(a)}function Eb(t){if(typeof t!="bigint")throw new Error("field order must be bigint");let e=t.toString(2).length;return Math.ceil(e/8)}function xh(t){let e=Eb(t);return e+Math.ceil(e/2)}function _b(t,e,s=!1){let r=t.length,n=Eb(e),i=xh(e);if(r<16||r<i||r>1024)throw new Error(`expected ${i}-1024 bytes of input, got ${r}`);let o=s?zr(t):jf(t),a=Wt(o,e-gt)+gt;return s?Wf(a,n):Mn(a,n)}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var e_=BigInt(0),wh=BigInt(1);function Ab(t,e){let s=(n,i)=>{let o=i.negate();return n?o:i},r=n=>{let i=Math.ceil(e/n)+1,o=2**(n-1);return{windows:i,windowSize:o}};return{constTimeNegate:s,unsafeLadder(n,i){let o=t.ZERO,a=n;for(;i>e_;)i&wh&&(o=o.add(a)),a=a.double(),i>>=wh;return o},precomputeWindow(n,i){let{windows:o,windowSize:a}=r(i),c=[],f=n,u=f;for(let l=0;l<o;l++){u=f,c.push(u);for(let d=1;d<a;d++)u=u.add(f),c.push(u);f=u.double()}return c},wNAF(n,i,o){let{windows:a,windowSize:c}=r(n),f=t.ZERO,u=t.BASE,l=BigInt(2**n-1),d=2**n,h=BigInt(n);for(let b=0;b<a;b++){let g=b*c,y=Number(o&l);o>>=h,y>c&&(y-=d,o+=wh);let w=g,_=g+Math.abs(y)-1,R=b%2!==0,x=y<0;y===0?u=u.add(s(R,i[w])):f=f.add(s(x,i[_]))}return{p:f,f:u}},wNAFCached(n,i,o,a){let c=n._WINDOW_SIZE||1,f=i.get(n);return f||(f=this.precomputeWindow(n,c),c!==1&&i.set(n,a(f))),this.wNAF(c,f,o)}}}function Eh(t){return bh(t.Fp),Hn(t,{n:"bigint",h:"bigint",Gx:"field",Gy:"field"},{nBitLength:"isSafeInteger",nByteLength:"isSafeInteger"}),Object.freeze({...yh(t.n,t.nBitLength),...t,p:t.Fp.ORDER})}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */function t_(t){let e=Eh(t);Hn(e,{a:"field",b:"field"},{allowedPrivateKeyLengths:"array",wrapPrivateKey:"boolean",isTorsionFree:"function",clearCofactor:"function",allowInfinityPoint:"boolean",fromBytes:"function",toBytes:"function"});let{endo:s,Fp:r,a:n}=e;if(s){if(!r.eql(n,r.ZERO))throw new Error("Endomorphism can only be defined for Koblitz curves that have a=0");if(typeof s!="object"||typeof s.beta!="bigint"||typeof s.splitScalar!="function")throw new Error("Expected endomorphism with beta: bigint and splitScalar: function")}return Object.freeze({...e})}var{bytesToNumberBE:s_,hexToBytes:r_}=ph,Ci={Err:class extends Error{constructor(e=""){super(e)}},_parseInt(t){let{Err:e}=Ci;if(t.length<2||t[0]!==2)throw new e("Invalid signature integer tag");let s=t[1],r=t.subarray(2,s+2);if(!s||r.length!==s)throw new e("Invalid signature integer: wrong length");if(r[0]&128)throw new e("Invalid signature integer: negative");if(r[0]===0&&!(r[1]&128))throw new e("Invalid signature integer: unnecessary leading zero");return{d:s_(r),l:t.subarray(s+2)}},toSig(t){let{Err:e}=Ci,s=typeof t=="string"?r_(t):t;if(!(s instanceof Uint8Array))throw new Error("ui8a expected");let r=s.length;if(r<2||s[0]!=48)throw new e("Invalid signature tag");if(s[1]!==r-2)throw new e("Invalid signature: incorrect length");let{d:n,l:i}=Ci._parseInt(s.subarray(2)),{d:o,l:a}=Ci._parseInt(i);if(a.length)throw new e("Invalid signature: left bytes after parsing");return{r:n,s:o}},hexFromSig(t){let e=f=>Number.parseInt(f[0],16)&8?"00"+f:f,s=f=>{let u=f.toString(16);return u.length&1?`0${u}`:u},r=e(s(t.s)),n=e(s(t.r)),i=r.length/2,o=n.length/2,a=s(i),c=s(o);return`30${s(o+i+4)}02${c}${n}02${a}${r}`}},qr=BigInt(0),Ms=BigInt(1),hU=BigInt(2),Ib=BigInt(3),mU=BigInt(4);function n_(t){let e=t_(t),{Fp:s}=e,r=e.toBytes||((b,g,y)=>{let w=g.toAffine();return No(Uint8Array.from([4]),s.toBytes(w.x),s.toBytes(w.y))}),n=e.fromBytes||(b=>{let g=b.subarray(1),y=s.fromBytes(g.subarray(0,s.BYTES)),w=s.fromBytes(g.subarray(s.BYTES,2*s.BYTES));return{x:y,y:w}});function i(b){let{a:g,b:y}=e,w=s.sqr(b),_=s.mul(w,b);return s.add(s.add(_,s.mul(b,g)),y)}if(!s.eql(s.sqr(e.Gy),i(e.Gx)))throw new Error("bad generator point: equation left != right");function o(b){return typeof b=="bigint"&&qr<b&&b<e.n}function a(b){if(!o(b))throw new Error("Expected valid bigint: 0 < bigint < curve.n")}function c(b){let{allowedPrivateKeyLengths:g,nByteLength:y,wrapPrivateKey:w,n:_}=e;if(g&&typeof b!="bigint"){if(b instanceof Uint8Array&&(b=Ti(b)),typeof b!="string"||!g.includes(b.length))throw new Error("Invalid key");b=b.padStart(y*2,"0")}let R;try{R=typeof b=="bigint"?b:zr(ks("private key",b,y))}catch{throw new Error(`private key must be ${y} bytes, hex or bigint, not ${typeof b}`)}return w&&(R=Wt(R,_)),a(R),R}let f=new Map;function u(b){if(!(b instanceof l))throw new Error("ProjectivePoint expected")}class l{constructor(g,y,w){if(this.px=g,this.py=y,this.pz=w,g==null||!s.isValid(g))throw new Error("x required");if(y==null||!s.isValid(y))throw new Error("y required");if(w==null||!s.isValid(w))throw new Error("z required")}static fromAffine(g){let{x:y,y:w}=g||{};if(!g||!s.isValid(y)||!s.isValid(w))throw new Error("invalid affine point");if(g instanceof l)throw new Error("projective point not allowed");let _=R=>s.eql(R,s.ZERO);return _(y)&&_(w)?l.ZERO:new l(y,w,s.ONE)}get x(){return this.toAffine().x}get y(){return this.toAffine().y}static normalizeZ(g){let y=s.invertBatch(g.map(w=>w.pz));return g.map((w,_)=>w.toAffine(y[_])).map(l.fromAffine)}static fromHex(g){let y=l.fromAffine(n(ks("pointHex",g)));return y.assertValidity(),y}static fromPrivateKey(g){return l.BASE.multiply(c(g))}_setWindowSize(g){this._WINDOW_SIZE=g,f.delete(this)}assertValidity(){if(this.is0()){if(e.allowInfinityPoint&&!s.is0(this.py))return;throw new Error("bad point: ZERO")}let{x:g,y}=this.toAffine();if(!s.isValid(g)||!s.isValid(y))throw new Error("bad point: x or y not FE");let w=s.sqr(y),_=i(g);if(!s.eql(w,_))throw new Error("bad point: equation left != right");if(!this.isTorsionFree())throw new Error("bad point: not in prime-order subgroup")}hasEvenY(){let{y:g}=this.toAffine();if(s.isOdd)return!s.isOdd(g);throw new Error("Field doesn't support isOdd")}equals(g){u(g);let{px:y,py:w,pz:_}=this,{px:R,py:x,pz:S}=g,P=s.eql(s.mul(y,S),s.mul(R,_)),H=s.eql(s.mul(w,S),s.mul(x,_));return P&&H}negate(){return new l(this.px,s.neg(this.py),this.pz)}double(){let{a:g,b:y}=e,w=s.mul(y,Ib),{px:_,py:R,pz:x}=this,S=s.ZERO,P=s.ZERO,H=s.ZERO,T=s.mul(_,_),U=s.mul(R,R),O=s.mul(x,x),L=s.mul(_,R);return L=s.add(L,L),H=s.mul(_,x),H=s.add(H,H),S=s.mul(g,H),P=s.mul(w,O),P=s.add(S,P),S=s.sub(U,P),P=s.add(U,P),P=s.mul(S,P),S=s.mul(L,S),H=s.mul(w,H),O=s.mul(g,O),L=s.sub(T,O),L=s.mul(g,L),L=s.add(L,H),H=s.add(T,T),T=s.add(H,T),T=s.add(T,O),T=s.mul(T,L),P=s.add(P,T),O=s.mul(R,x),O=s.add(O,O),T=s.mul(O,L),S=s.sub(S,T),H=s.mul(O,U),H=s.add(H,H),H=s.add(H,H),new l(S,P,H)}add(g){u(g);let{px:y,py:w,pz:_}=this,{px:R,py:x,pz:S}=g,P=s.ZERO,H=s.ZERO,T=s.ZERO,U=e.a,O=s.mul(e.b,Ib),L=s.mul(y,R),F=s.mul(w,x),pe=s.mul(_,S),Ee=s.add(y,w),A=s.add(R,x);Ee=s.mul(Ee,A),A=s.add(L,F),Ee=s.sub(Ee,A),A=s.add(y,_);let B=s.add(R,S);return A=s.mul(A,B),B=s.add(L,pe),A=s.sub(A,B),B=s.add(w,_),P=s.add(x,S),B=s.mul(B,P),P=s.add(F,pe),B=s.sub(B,P),T=s.mul(U,A),P=s.mul(O,pe),T=s.add(P,T),P=s.sub(F,T),T=s.add(F,T),H=s.mul(P,T),F=s.add(L,L),F=s.add(F,L),pe=s.mul(U,pe),A=s.mul(O,A),F=s.add(F,pe),pe=s.sub(L,pe),pe=s.mul(U,pe),A=s.add(A,pe),L=s.mul(F,A),H=s.add(H,L),L=s.mul(B,A),P=s.mul(Ee,P),P=s.sub(P,L),L=s.mul(Ee,F),T=s.mul(B,T),T=s.add(T,L),new l(P,H,T)}subtract(g){return this.add(g.negate())}is0(){return this.equals(l.ZERO)}wNAF(g){return h.wNAFCached(this,f,g,y=>{let w=s.invertBatch(y.map(_=>_.pz));return y.map((_,R)=>_.toAffine(w[R])).map(l.fromAffine)})}multiplyUnsafe(g){let y=l.ZERO;if(g===qr)return y;if(a(g),g===Ms)return this;let{endo:w}=e;if(!w)return h.unsafeLadder(this,g);let{k1neg:_,k1:R,k2neg:x,k2:S}=w.splitScalar(g),P=y,H=y,T=this;for(;R>qr||S>qr;)R&Ms&&(P=P.add(T)),S&Ms&&(H=H.add(T)),T=T.double(),R>>=Ms,S>>=Ms;return _&&(P=P.negate()),x&&(H=H.negate()),H=new l(s.mul(H.px,w.beta),H.py,H.pz),P.add(H)}multiply(g){a(g);let y=g,w,_,{endo:R}=e;if(R){let{k1neg:x,k1:S,k2neg:P,k2:H}=R.splitScalar(y),{p:T,f:U}=this.wNAF(S),{p:O,f:L}=this.wNAF(H);T=h.constTimeNegate(x,T),O=h.constTimeNegate(P,O),O=new l(s.mul(O.px,R.beta),O.py,O.pz),w=T.add(O),_=U.add(L)}else{let{p:x,f:S}=this.wNAF(y);w=x,_=S}return l.normalizeZ([w,_])[0]}multiplyAndAddUnsafe(g,y,w){let _=l.BASE,R=(S,P)=>P===qr||P===Ms||!S.equals(_)?S.multiplyUnsafe(P):S.multiply(P),x=R(this,y).add(R(g,w));return x.is0()?void 0:x}toAffine(g){let{px:y,py:w,pz:_}=this,R=this.is0();g==null&&(g=R?s.ONE:s.inv(_));let x=s.mul(y,g),S=s.mul(w,g),P=s.mul(_,g);if(R)return{x:s.ZERO,y:s.ZERO};if(!s.eql(P,s.ONE))throw new Error("invZ was invalid");return{x,y:S}}isTorsionFree(){let{h:g,isTorsionFree:y}=e;if(g===Ms)return!0;if(y)return y(l,this);throw new Error("isTorsionFree() has not been declared for the elliptic curve")}clearCofactor(){let{h:g,clearCofactor:y}=e;return g===Ms?this:y?y(l,this):this.multiplyUnsafe(e.h)}toRawBytes(g=!0){return this.assertValidity(),r(l,this,g)}toHex(g=!0){return Ti(this.toRawBytes(g))}}l.BASE=new l(e.Gx,e.Gy,s.ONE),l.ZERO=new l(s.ZERO,s.ONE,s.ZERO);let d=e.nBitLength,h=Ab(l,e.endo?Math.ceil(d/2):d);return{CURVE:e,ProjectivePoint:l,normPrivateKeyToScalar:c,weierstrassEquation:i,isWithinCurveOrder:o}}function i_(t){let e=Eh(t);return Hn(e,{hash:"hash",hmac:"function",randomBytes:"function"},{bits2int:"function",bits2int_modN:"function",lowS:"boolean"}),Object.freeze({lowS:!0,...e})}function Bb(t){let e=i_(t),{Fp:s,n:r}=e,n=s.BYTES+1,i=2*s.BYTES+1;function o(A){return qr<A&&A<s.ORDER}function a(A){return Wt(A,r)}function c(A){return Yf(A,r)}let{ProjectivePoint:f,normPrivateKeyToScalar:u,weierstrassEquation:l,isWithinCurveOrder:d}=n_({...e,toBytes(A,B,q){let Z=B.toAffine(),K=s.toBytes(Z.x),D=No;return q?D(Uint8Array.from([B.hasEvenY()?2:3]),K):D(Uint8Array.from([4]),K,s.toBytes(Z.y))},fromBytes(A){let B=A.length,q=A[0],Z=A.subarray(1);if(B===n&&(q===2||q===3)){let K=zr(Z);if(!o(K))throw new Error("Point is not on curve");let D=l(K),ee=s.sqrt(D),C=(ee&Ms)===Ms;return(q&1)===1!==C&&(ee=s.neg(ee)),{x:K,y:ee}}else if(B===i&&q===4){let K=s.fromBytes(Z.subarray(0,s.BYTES)),D=s.fromBytes(Z.subarray(s.BYTES,2*s.BYTES));return{x:K,y:D}}else throw new Error(`Point of length ${B} was invalid. Expected ${n} compressed bytes or ${i} uncompressed bytes`)}}),h=A=>Ti(Mn(A,e.nByteLength));function b(A){let B=r>>Ms;return A>B}function g(A){return b(A)?a(-A):A}let y=(A,B,q)=>zr(A.slice(B,q));class w{constructor(B,q,Z){this.r=B,this.s=q,this.recovery=Z,this.assertValidity()}static fromCompact(B){let q=e.nByteLength;return B=ks("compactSignature",B,q*2),new w(y(B,0,q),y(B,q,2*q))}static fromDER(B){let{r:q,s:Z}=Ci.toSig(ks("DER",B));return new w(q,Z)}assertValidity(){if(!d(this.r))throw new Error("r must be 0 < r < CURVE.n");if(!d(this.s))throw new Error("s must be 0 < s < CURVE.n")}addRecoveryBit(B){return new w(this.r,this.s,B)}recoverPublicKey(B){let{r:q,s:Z,recovery:K}=this,D=H(ks("msgHash",B));if(K==null||![0,1,2,3].includes(K))throw new Error("recovery id invalid");let ee=K===2||K===3?q+e.n:q;if(ee>=s.ORDER)throw new Error("recovery id 2 or 3 invalid");let C=(K&1)===0?"02":"03",k=f.fromHex(C+h(ee)),N=c(ee),V=a(-D*N),J=a(Z*N),X=f.BASE.multiplyAndAddUnsafe(k,V,J);if(!X)throw new Error("point at infinify");return X.assertValidity(),X}hasHighS(){return b(this.s)}normalizeS(){return this.hasHighS()?new w(this.r,a(-this.s),this.recovery):this}toDERRawBytes(){return Si(this.toDERHex())}toDERHex(){return Ci.hexFromSig({r:this.r,s:this.s})}toCompactRawBytes(){return Si(this.toCompactHex())}toCompactHex(){return h(this.r)+h(this.s)}}let _={isValidPrivateKey(A){try{return u(A),!0}catch{return!1}},normPrivateKeyToScalar:u,randomPrivateKey:()=>{let A=xh(e.n);return _b(e.randomBytes(A),e.n)},precompute(A=8,B=f.BASE){return B._setWindowSize(A),B.multiply(BigInt(3)),B}};function R(A,B=!0){return f.fromPrivateKey(A).toRawBytes(B)}function x(A){let B=A instanceof Uint8Array,q=typeof A=="string",Z=(B||q)&&A.length;return B?Z===n||Z===i:q?Z===2*n||Z===2*i:A instanceof f}function S(A,B,q=!0){if(x(A))throw new Error("first arg must be private key");if(!x(B))throw new Error("second arg must be public key");return f.fromHex(B).multiply(u(A)).toRawBytes(q)}let P=e.bits2int||function(A){let B=zr(A),q=A.length*8-e.nBitLength;return q>0?B>>BigInt(q):B},H=e.bits2int_modN||function(A){return a(P(A))},T=Na(e.nBitLength);function U(A){if(typeof A!="bigint")throw new Error("bigint expected");if(!(qr<=A&&A<T))throw new Error(`bigint expected < 2^${e.nBitLength}`);return Mn(A,e.nByteLength)}function O(A,B,q=L){if(["recovered","canonical"].some(ae=>ae in q))throw new Error("sign() legacy options not supported");let{hash:Z,randomBytes:K}=e,{lowS:D,prehash:ee,extraEntropy:C}=q;D==null&&(D=!0),A=ks("msgHash",A),ee&&(A=ks("prehashed msgHash",Z(A)));let k=H(A),N=u(B),V=[U(N),U(k)];if(C!=null){let ae=C===!0?K(s.BYTES):C;V.push(ks("extraEntropy",ae))}let J=No(...V),X=k;function te(ae){let ne=P(ae);if(!d(ne))return;let Te=c(ne),W=f.BASE.multiply(ne).toAffine(),oe=a(W.x);if(oe===qr)return;let ke=a(Te*a(X+oe*N));if(ke===qr)return;let Ce=(W.x===oe?0:2)|Number(W.y&Ms),Oe=ke;return D&&b(ke)&&(Oe=g(ke),Ce^=1),new w(oe,Oe,Ce)}return{seed:J,k2sig:te}}let L={lowS:e.lowS,prehash:!1},F={lowS:e.lowS,prehash:!1};function pe(A,B,q=L){let{seed:Z,k2sig:K}=O(A,B,q),D=e;return mh(D.hash.outputLen,D.nByteLength,D.hmac)(Z,K)}f.BASE._setWindowSize(8);function Ee(A,B,q,Z=F){let K=A;if(B=ks("msgHash",B),q=ks("publicKey",q),"strict"in Z)throw new Error("options.strict was renamed to lowS");let{lowS:D,prehash:ee}=Z,C,k;try{if(typeof K=="string"||K instanceof Uint8Array)try{C=w.fromDER(K)}catch(W){if(!(W instanceof Ci.Err))throw W;C=w.fromCompact(K)}else if(typeof K=="object"&&typeof K.r=="bigint"&&typeof K.s=="bigint"){let{r:W,s:oe}=K;C=new w(W,oe)}else throw new Error("PARSE");k=f.fromHex(q)}catch(W){if(W.message==="PARSE")throw new Error("signature must be Signature instance, Uint8Array or hex string");return!1}if(D&&C.hasHighS())return!1;ee&&(B=e.hash(B));let{r:N,s:V}=C,J=H(B),X=c(V),te=a(J*X),ae=a(N*X),ne=f.BASE.multiplyAndAddUnsafe(k,te,ae)?.toAffine();return ne?a(ne.x)===N:!1}return{CURVE:e,getPublicKey:R,getSharedSecret:S,sign:pe,verify:Ee,ProjectivePoint:f,Signature:w,utils:_}}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */function o_(t){return{hash:t,hmac:(e,...s)=>dh(t,e,Yg(...s)),randomBytes:Jg}}function kb(t,e){let s=r=>Bb({...t,...o_(r)});return Object.freeze({...s(e),create:s})}/*! noble-curves - MIT License (c) 2022 Paul Miller (paulmillr.com) */var Pb=BigInt("0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2f"),Tb=BigInt("0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141"),a_=BigInt(1),_h=BigInt(2),Sb=(t,e)=>(t+e/_h)/e;function c_(t){let e=Pb,s=BigInt(3),r=BigInt(6),n=BigInt(11),i=BigInt(22),o=BigInt(23),a=BigInt(44),c=BigInt(88),f=t*t*t%e,u=f*f*t%e,l=Ts(u,s,e)*u%e,d=Ts(l,s,e)*u%e,h=Ts(d,_h,e)*f%e,b=Ts(h,n,e)*h%e,g=Ts(b,i,e)*b%e,y=Ts(g,a,e)*g%e,w=Ts(y,c,e)*y%e,_=Ts(w,a,e)*g%e,R=Ts(_,s,e)*u%e,x=Ts(R,o,e)*b%e,S=Ts(x,r,e)*f%e,P=Ts(S,_h,e);if(!Ah.eql(Ah.sqr(P),t))throw new Error("Cannot find square root");return P}var Ah=wb(Pb,void 0,void 0,{sqrt:c_}),Kr=kb({a:BigInt(0),b:BigInt(7),Fp:Ah,n:Tb,Gx:BigInt("55066263022277343669578718895168534326250603453777594175500187360389116729240"),Gy:BigInt("32670510020758816978083085130507043184471273380659243275938904335757337482424"),h:BigInt(1),lowS:!0,endo:{beta:BigInt("0x7ae96a2b657c07106e64479eac3434e99cf0497512f58995c1396c28719501ee"),splitScalar:t=>{let e=Tb,s=BigInt("0x3086d221a7d46bcde86c90e49284eb15"),r=-a_*BigInt("0xe4437ed6010e88286f547fa90abfe4c3"),n=BigInt("0x114ca50f7a8e2f3f657c1108d9d44cfd8"),i=s,o=BigInt("0x100000000000000000000000000000000"),a=Sb(i*t,e),c=Sb(-r*t,e),f=Wt(t-a*s-c*n,e),u=Wt(-a*r-c*i,e),l=f>o,d=u>o;if(l&&(f=e-f),d&&(u=e-u),f>o||u>o)throw new Error("splitScalar: Endomorphism failed, k="+t);return{k1neg:l,k1:f,k2neg:d,k2:u}}}},Xg),AU=BigInt(0);var IU=Kr.ProjectivePoint;var vi="0x0000000000000000000000000000000000000000000000000000000000000000";var Cb=BigInt(0),vb=BigInt(1),Lb=BigInt(2),Ob=BigInt(27),Nb=BigInt(28),Zf=BigInt(35),Ro={};function Rb(t){return Ii(Oo(t),32)}var Go=class t{#e;#t;#r;#n;get r(){return this.#e}set r(e){z(Ln(e)===32,"invalid r","value",e),this.#e=Pe(e)}get s(){return this.#t}set s(e){z(Ln(e)===32,"invalid s","value",e);let s=Pe(e);z(parseInt(s.substring(0,3))<8,"non-canonical s","value",s),this.#t=s}get v(){return this.#r}set v(e){let s=ns(e,"value");z(s===27||s===28,"invalid v","v",e),this.#r=s}get networkV(){return this.#n}get legacyChainId(){let e=this.networkV;return e==null?null:t.getChainId(e)}get yParity(){return this.v===27?0:1}get yParityAndS(){let e=Ye(this.s);return this.yParity&&(e[0]|=128),Pe(e)}get compactSerialized(){return Ct([this.r,this.yParityAndS])}get serialized(){return Ct([this.r,this.s,this.yParity?"0x1c":"0x1b"])}constructor(e,s,r,n){vn(e,Ro,"Signature"),this.#e=s,this.#t=r,this.#r=n,this.#n=null}[Symbol.for("nodejs.util.inspect.custom")](){return`Signature { r: "${this.r}", s: "${this.s}", yParity: ${this.yParity}, networkV: ${this.networkV} }`}clone(){let e=new t(Ro,this.r,this.s,this.v);return this.networkV&&(e.#n=this.networkV),e}toJSON(){let e=this.networkV;return{_type:"signature",networkV:e!=null?e.toString():null,r:this.r,s:this.s,v:this.v}}static getChainId(e){let s=vt(e,"v");return s==Ob||s==Nb?Cb:(z(s>=Zf,"invalid EIP-155 v","v",e),(s-Zf)/Lb)}static getChainIdV(e,s){return vt(e)*Lb+BigInt(35+s-27)}static getNormalizedV(e){let s=vt(e);return s===Cb||s===Ob?27:s===vb||s===Nb?28:(z(s>=Zf,"invalid v","v",e),s&vb?27:28)}static from(e){function s(f,u){z(f,u,"signature",e)}if(e==null)return new t(Ro,vi,vi,27);if(typeof e=="string"){let f=Ye(e,"signature");if(f.length===64){let u=Pe(f.slice(0,32)),l=f.slice(32,64),d=l[0]&128?28:27;return l[0]&=127,new t(Ro,u,Pe(l),d)}if(f.length===65){let u=Pe(f.slice(0,32)),l=f.slice(32,64);s((l[0]&128)===0,"non-canonical s");let d=t.getNormalizedV(f[64]);return new t(Ro,u,Pe(l),d)}s(!1,"invalid raw signature length")}if(e instanceof t)return e.clone();let r=e.r;s(r!=null,"missing r");let n=Rb(r),i=(function(f,u){if(f!=null)return Rb(f);if(u!=null){s(gs(u,32),"invalid yParityAndS");let l=Ye(u);return l[0]&=127,Pe(l)}s(!1,"missing s")})(e.s,e.yParityAndS);s((Ye(i)[0]&128)==0,"non-canonical s");let{networkV:o,v:a}=(function(f,u,l){if(f!=null){let d=vt(f);return{networkV:d>=Zf?d:void 0,v:t.getNormalizedV(d)}}if(u!=null)return s(gs(u,32),"invalid yParityAndS"),{v:Ye(u)[0]&128?28:27};if(l!=null){switch(ns(l,"sig.yParity")){case 0:return{v:27};case 1:return{v:28}}s(!1,"invalid yParity")}s(!1,"missing v")})(e.v,e.yParityAndS,e.yParity),c=new t(Ro,n,i,a);return o&&(c.#n=o),s(e.yParity==null||ns(e.yParity,"sig.yParity")===c.yParity,"yParity mismatch"),s(e.yParityAndS==null||e.yParityAndS===c.yParityAndS,"yParityAndS mismatch"),c}};var Li=class t{#e;constructor(e){z(Ln(e)===32,"invalid private key","privateKey","[REDACTED]"),this.#e=Pe(e)}get privateKey(){return this.#e}get publicKey(){return t.computePublicKey(this.#e)}get compressedPublicKey(){return t.computePublicKey(this.#e,!0)}sign(e){z(Ln(e)===32,"invalid digest length","digest",e);let s=Kr.sign(bt(e),bt(this.#e),{lowS:!0});return Go.from({r:Fs(s.r,32),s:Fs(s.s,32),v:s.recovery?28:27})}computeSharedSecret(e){let s=t.computePublicKey(e);return Pe(Kr.getSharedSecret(bt(this.#e),Ye(s),!1))}static computePublicKey(e,s){let r=Ye(e,"key");if(r.length===32){let i=Kr.getPublicKey(r,!!s);return Pe(i)}if(r.length===64){let i=new Uint8Array(65);i[0]=4,i.set(r,1),r=i}let n=Kr.ProjectivePoint.fromHex(r);return Pe(n.toRawBytes(s))}static recoverPublicKey(e,s){z(Ln(e)===32,"invalid digest length","digest",e);let r=Go.from(s),n=Kr.Signature.fromCompact(bt(Ct([r.r,r.s])));n=n.addRecoveryBit(r.yParity);let i=n.recoverPublicKey(bt(e));return z(i!=null,"invalid signature for digest","signature",s),"0x"+i.toHex(!1)}static addPoints(e,s,r){let n=Kr.ProjectivePoint.fromHex(t.computePublicKey(e).substring(2)),i=Kr.ProjectivePoint.fromHex(t.computePublicKey(s).substring(2));return"0x"+n.add(i).toHex(!!r)}};var f_=BigInt(0),d_=BigInt(36);function Gb(t){t=t.toLowerCase();let e=t.substring(2).split(""),s=new Uint8Array(40);for(let n=0;n<40;n++)s[n]=e[n].charCodeAt(0);let r=Ye(at(s));for(let n=0;n<40;n+=2)r[n>>1]>>4>=8&&(e[n]=e[n].toUpperCase()),(r[n>>1]&15)>=8&&(e[n+1]=e[n+1].toUpperCase());return"0x"+e.join("")}var Ih={};for(let t=0;t<10;t++)Ih[String(t)]=String(t);for(let t=0;t<26;t++)Ih[String.fromCharCode(65+t)]=String(10+t);var Ub=15;function u_(t){t=t.toUpperCase(),t=t.substring(4)+t.substring(0,2)+"00";let e=t.split("").map(r=>Ih[r]).join("");for(;e.length>=Ub;){let r=e.substring(0,Ub);e=parseInt(r,10)%97+e.substring(r.length)}let s=String(98-parseInt(e,10)%97);for(;s.length<2;)s="0"+s;return s}var l_=(function(){let t={};for(let e=0;e<36;e++){let s="0123456789abcdefghijklmnopqrstuvwxyz"[e];t[s]=BigInt(e)}return t})();function h_(t){t=t.toLowerCase();let e=f_;for(let s=0;s<t.length;s++)e=e*d_+l_[t[s]];return e}function is(t){if(z(typeof t=="string","invalid address","address",t),t.match(/^(0x)?[0-9a-fA-F]{40}$/)){t.startsWith("0x")||(t="0x"+t);let e=Gb(t);return z(!t.match(/([A-F].*[a-f])|([a-f].*[A-F])/)||e===t,"bad address checksum","address",t),e}if(t.match(/^XE[0-9]{2}[0-9A-Za-z]{30,31}$/)){z(t.substring(2,4)===u_(t),"bad icap checksum","address",t);let e=h_(t.substring(4)).toString(16);for(;e.length<40;)e="0"+e;return Gb("0x"+e)}z(!1,"invalid address","address",t)}var Qs={};function ue(t,e){let s=!1;return e<0&&(s=!0,e*=-1),new ht(Qs,`${s?"":"u"}int${e}`,t,{signed:s,width:e})}function ze(t,e){return new ht(Qs,`bytes${e||""}`,t,{size:e})}var Db=Symbol.for("_ethers_typed"),ht=class t{type;value;#e;_typedSymbol;constructor(e,s,r,n){n==null&&(n=null),vn(Qs,e,"Typed"),Fe(this,{_typedSymbol:Db,type:s,value:r}),this.#e=n,this.format()}format(){if(this.type==="array")throw new Error("");if(this.type==="dynamicArray")throw new Error("");return this.type==="tuple"?`tuple(${this.value.map(e=>e.format()).join(",")})`:this.type}defaultValue(){return 0}minValue(){return 0}maxValue(){return 0}isBigInt(){return!!this.type.match(/^u?int[0-9]+$/)}isData(){return this.type.startsWith("bytes")}isString(){return this.type==="string"}get tupleName(){if(this.type!=="tuple")throw TypeError("not a tuple");return this.#e}get arrayLength(){if(this.type!=="array")throw TypeError("not an array");return this.#e===!0?-1:this.#e===!1?this.value.length:null}static from(e,s){return new t(Qs,e,s)}static uint8(e){return ue(e,8)}static uint16(e){return ue(e,16)}static uint24(e){return ue(e,24)}static uint32(e){return ue(e,32)}static uint40(e){return ue(e,40)}static uint48(e){return ue(e,48)}static uint56(e){return ue(e,56)}static uint64(e){return ue(e,64)}static uint72(e){return ue(e,72)}static uint80(e){return ue(e,80)}static uint88(e){return ue(e,88)}static uint96(e){return ue(e,96)}static uint104(e){return ue(e,104)}static uint112(e){return ue(e,112)}static uint120(e){return ue(e,120)}static uint128(e){return ue(e,128)}static uint136(e){return ue(e,136)}static uint144(e){return ue(e,144)}static uint152(e){return ue(e,152)}static uint160(e){return ue(e,160)}static uint168(e){return ue(e,168)}static uint176(e){return ue(e,176)}static uint184(e){return ue(e,184)}static uint192(e){return ue(e,192)}static uint200(e){return ue(e,200)}static uint208(e){return ue(e,208)}static uint216(e){return ue(e,216)}static uint224(e){return ue(e,224)}static uint232(e){return ue(e,232)}static uint240(e){return ue(e,240)}static uint248(e){return ue(e,248)}static uint256(e){return ue(e,256)}static uint(e){return ue(e,256)}static int8(e){return ue(e,-8)}static int16(e){return ue(e,-16)}static int24(e){return ue(e,-24)}static int32(e){return ue(e,-32)}static int40(e){return ue(e,-40)}static int48(e){return ue(e,-48)}static int56(e){return ue(e,-56)}static int64(e){return ue(e,-64)}static int72(e){return ue(e,-72)}static int80(e){return ue(e,-80)}static int88(e){return ue(e,-88)}static int96(e){return ue(e,-96)}static int104(e){return ue(e,-104)}static int112(e){return ue(e,-112)}static int120(e){return ue(e,-120)}static int128(e){return ue(e,-128)}static int136(e){return ue(e,-136)}static int144(e){return ue(e,-144)}static int152(e){return ue(e,-152)}static int160(e){return ue(e,-160)}static int168(e){return ue(e,-168)}static int176(e){return ue(e,-176)}static int184(e){return ue(e,-184)}static int192(e){return ue(e,-192)}static int200(e){return ue(e,-200)}static int208(e){return ue(e,-208)}static int216(e){return ue(e,-216)}static int224(e){return ue(e,-224)}static int232(e){return ue(e,-232)}static int240(e){return ue(e,-240)}static int248(e){return ue(e,-248)}static int256(e){return ue(e,-256)}static int(e){return ue(e,-256)}static bytes1(e){return ze(e,1)}static bytes2(e){return ze(e,2)}static bytes3(e){return ze(e,3)}static bytes4(e){return ze(e,4)}static bytes5(e){return ze(e,5)}static bytes6(e){return ze(e,6)}static bytes7(e){return ze(e,7)}static bytes8(e){return ze(e,8)}static bytes9(e){return ze(e,9)}static bytes10(e){return ze(e,10)}static bytes11(e){return ze(e,11)}static bytes12(e){return ze(e,12)}static bytes13(e){return ze(e,13)}static bytes14(e){return ze(e,14)}static bytes15(e){return ze(e,15)}static bytes16(e){return ze(e,16)}static bytes17(e){return ze(e,17)}static bytes18(e){return ze(e,18)}static bytes19(e){return ze(e,19)}static bytes20(e){return ze(e,20)}static bytes21(e){return ze(e,21)}static bytes22(e){return ze(e,22)}static bytes23(e){return ze(e,23)}static bytes24(e){return ze(e,24)}static bytes25(e){return ze(e,25)}static bytes26(e){return ze(e,26)}static bytes27(e){return ze(e,27)}static bytes28(e){return ze(e,28)}static bytes29(e){return ze(e,29)}static bytes30(e){return ze(e,30)}static bytes31(e){return ze(e,31)}static bytes32(e){return ze(e,32)}static address(e){return new t(Qs,"address",e)}static bool(e){return new t(Qs,"bool",!!e)}static bytes(e){return new t(Qs,"bytes",e)}static string(e){return new t(Qs,"string",e)}static array(e,s){throw new Error("not implemented yet")}static tuple(e,s){throw new Error("not implemented yet")}static overrides(e){return new t(Qs,"overrides",Object.assign({},e))}static isTyped(e){return e&&typeof e=="object"&&"_typedSymbol"in e&&e._typedSymbol===Db}static dereference(e,s){if(t.isTyped(e)){if(e.type!==s)throw new Error(`invalid type: expecetd ${s}, got ${e.type}`);return e.value}return e}};var Jf=class extends It{constructor(e){super("address","address",e,!1)}defaultValue(){return"0x0000000000000000000000000000000000000000"}encode(e,s){let r=ht.dereference(s,"string");try{r=is(r)}catch(n){return this._throwError(n.message,s)}return e.writeValue(r)}decode(e){return is(Fs(e.readValue(),20))}};var Xf=class extends It{coder;constructor(e){super(e.name,e.type,"_",e.dynamic),this.coder=e}defaultValue(){return this.coder.defaultValue()}encode(e,s){return this.coder.encode(e,s)}decode(e){return this.coder.decode(e)}};function Bh(t,e,s){let r=[];if(Array.isArray(s))r=s;else if(s&&typeof s=="object"){let c={};r=e.map(f=>{let u=f.localName;return We(u,"cannot encode object for signature with missing names","INVALID_ARGUMENT",{argument:"values",info:{coder:f},value:s}),We(!c[u],"cannot encode object for signature with duplicate names","INVALID_ARGUMENT",{argument:"values",info:{coder:f},value:s}),c[u]=!0,s[u]})}else z(!1,"invalid tuple value","tuple",s);z(e.length===r.length,"types/value length mismatch","tuple",s);let n=new ki,i=new ki,o=[];e.forEach((c,f)=>{let u=r[f];if(c.dynamic){let l=i.length;c.encode(i,u);let d=n.writeUpdatableValue();o.push(h=>{d(h+l)})}else c.encode(n,u)}),o.forEach(c=>{c(n.length)});let a=t.appendWriter(n);return a+=t.appendWriter(i),a}function kh(t,e){let s=[],r=[],n=t.subReader(0);return e.forEach(i=>{let o=null;if(i.dynamic){let a=t.readIndex(),c=n.subReader(a);try{o=i.decode(c)}catch(f){if(vf(f,"BUFFER_OVERRUN"))throw f;o=f,o.baseType=i.name,o.name=i.localName,o.type=i.type}}else try{o=i.decode(t)}catch(a){if(vf(a,"BUFFER_OVERRUN"))throw a;o=a,o.baseType=i.name,o.name=i.localName,o.type=i.type}if(o==null)throw new Error("investigate");s.push(o),r.push(i.localName||null)}),Er.fromItems(s,r)}var Qf=class extends It{coder;length;constructor(e,s,r){let n=e.type+"["+(s>=0?s:"")+"]",i=s===-1||e.dynamic;super("array",n,r,i),Fe(this,{coder:e,length:s})}defaultValue(){let e=this.coder.defaultValue(),s=[];for(let r=0;r<this.length;r++)s.push(e);return s}encode(e,s){let r=ht.dereference(s,"array");Array.isArray(r)||this._throwError("expected array value",r);let n=this.length;n===-1&&(n=r.length,e.writeValue(r.length)),ka(r.length,n,"coder array"+(this.localName?" "+this.localName:""));let i=[];for(let o=0;o<r.length;o++)i.push(this.coder);return Bh(e,i,r)}decode(e){let s=this.length;s===-1&&(s=e.readIndex(),We(s*Dt<=e.dataLength,"insufficient data length","BUFFER_OVERRUN",{buffer:e.bytes,offset:s*Dt,length:e.dataLength}));let r=[];for(let n=0;n<s;n++)r.push(new Xf(this.coder));return kh(e,r)}};var ed=class extends It{constructor(e){super("bool","bool",e,!1)}defaultValue(){return!1}encode(e,s){let r=ht.dereference(s,"bool");return e.writeValue(r?1:0)}decode(e){return!!e.readValue()}};var Ra=class extends It{constructor(e,s){super(e,e,s,!0)}defaultValue(){return"0x"}encode(e,s){s=bt(s);let r=e.writeValue(s.length);return r+=e.writeBytes(s),r}decode(e){return e.readBytes(e.readIndex(),!0)}},td=class extends Ra{constructor(e){super("bytes",e)}decode(e){return Pe(super.decode(e))}};var sd=class extends It{size;constructor(e,s){let r="bytes"+String(e);super(r,r,s,!1),Fe(this,{size:e},{size:"number"})}defaultValue(){return"0x0000000000000000000000000000000000000000000000000000000000000000".substring(0,2+this.size*2)}encode(e,s){let r=bt(ht.dereference(s,this.type));return r.length!==this.size&&this._throwError("incorrect data length",s),e.writeBytes(r)}decode(e){return Pe(e.readBytes(this.size))}};var p_=new Uint8Array([]),rd=class extends It{constructor(e){super("null","",e,!1)}defaultValue(){return null}encode(e,s){return s!=null&&this._throwError("not null",s),e.writeBytes(p_)}decode(e){return e.readBytes(0),null}};var g_=BigInt(0),b_=BigInt(1),y_=BigInt("0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"),nd=class extends It{size;signed;constructor(e,s,r){let n=(s?"int":"uint")+e*8;super(n,n,r,!1),Fe(this,{size:e,signed:s},{size:"number",signed:"boolean"})}defaultValue(){return 0}encode(e,s){let r=vt(ht.dereference(s,this.type)),n=Nn(y_,Dt*8);if(this.signed){let i=Nn(n,this.size*8-1);(r>i||r<-(i+b_))&&this._throwError("value out-of-bounds",s),r=Ta(r,8*Dt)}else(r<g_||r>Nn(n,this.size*8))&&this._throwError("value out-of-bounds",s);return e.writeValue(r)}decode(e){let s=Nn(e.readValue(),this.size*8);return this.signed&&(s=nh(s,this.size*8)),s}};var id=class extends Ra{constructor(e){super("string",e)}defaultValue(){return""}encode(e,s){return super.encode(e,Pa(ht.dereference(s,"string")))}decode(e){return ah(super.decode(e))}};var Oi=class extends It{coders;constructor(e,s){let r=!1,n=[];e.forEach(o=>{o.dynamic&&(r=!0),n.push(o.type)});let i="tuple("+n.join(",")+")";super("tuple",i,s,r),Fe(this,{coders:Object.freeze(e.slice())})}defaultValue(){let e=[];this.coders.forEach(r=>{e.push(r.defaultValue())});let s=this.coders.reduce((r,n)=>{let i=n.localName;return i&&(r[i]||(r[i]=0),r[i]++),r},{});return this.coders.forEach((r,n)=>{let i=r.localName;!i||s[i]!==1||(i==="length"&&(i="_length"),e[i]==null&&(e[i]=e[n]))}),Object.freeze(e)}encode(e,s){let r=ht.dereference(s,"tuple");return Bh(e,this.coders,r)}decode(e){return kh(e,this.coders)}};function Fb(t){let e;return typeof t=="string"?e=Li.computePublicKey(t,!1):e=t.publicKey,is(at("0x"+e.substring(4)).substring(26))}function Th(t,e){return Fb(Li.recoverPublicKey(t,e))}function bs(t){return at(Pa(t))}var Vb=new Uint8Array(32);Vb.fill(0);var x_=BigInt(-1),zb=BigInt(0),qb=BigInt(1),w_=BigInt("0xffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff");function E_(t){let e=Ye(t),s=e.length%32;return s?Ct([e,Vb.slice(s)]):Pe(e)}var __=Fs(qb,32),A_=Fs(zb,32),Mb={name:"string",version:"string",chainId:"uint256",verifyingContract:"address",salt:"bytes32"},Sh=["name","version","chainId","verifyingContract","salt"];function Hb(t){return function(e){return z(typeof e=="string",`invalid domain value for ${JSON.stringify(t)}`,`domain.${t}`,e),e}}var I_={name:Hb("name"),version:Hb("version"),chainId:function(t){let e=vt(t,"domain.chainId");return z(e>=0,"invalid chain ID","domain.chainId",t),Number.isSafeInteger(e)?Number(e):oh(e)},verifyingContract:function(t){try{return is(t).toLowerCase()}catch{}z(!1,'invalid domain value "verifyingContract"',"domain.verifyingContract",t)},salt:function(t){let e=Ye(t,"domain.salt");return z(e.length===32,'invalid domain value "salt"',"domain.salt",t),Pe(e)}};function Ph(t){{let e=t.match(/^(u?)int(\d+)$/);if(e){let s=e[1]==="",r=parseInt(e[2]);z(r%8===0&&r!==0&&r<=256&&e[2]===String(r),"invalid numeric width","type",t);let n=Nn(w_,s?r-1:r),i=s?(n+qb)*x_:zb;return function(o){let a=vt(o,"value");return z(a>=i&&a<=n,`value out-of-bounds for ${t}`,"value",a),Fs(s?Ta(a,256):a,32)}}}{let e=t.match(/^bytes(\d+)$/);if(e){let s=parseInt(e[1]);return z(s!==0&&s<=32&&e[1]===String(s),"invalid bytes width","type",t),function(r){let n=Ye(r);return z(n.length===s,`invalid length for ${t}`,"value",r),E_(r)}}}switch(t){case"address":return function(e){return Ii(is(e),32)};case"bool":return function(e){return e?__:A_};case"bytes":return function(e){return at(e)};case"string":return function(e){return bs(e)}}return null}function $b(t,e){return`${t}(${e.map(({name:s,type:r})=>r+" "+s).join(",")})`}function od(t){let e=t.match(/^([^\x5b]*)((\x5b\d*\x5d)*)(\x5b(\d*)\x5d)$/);return e?{base:e[1],index:e[2]+e[4],array:{base:e[1],prefix:e[1]+e[2],count:e[5]?parseInt(e[5]):-1}}:{base:t}}var Ga=class t{primaryType;#e;get types(){return JSON.parse(this.#e)}#t;#r;constructor(e){this.#t=new Map,this.#r=new Map;let s=new Map,r=new Map,n=new Map,i={};Object.keys(e).forEach(c=>{i[c]=e[c].map(({name:f,type:u})=>{let{base:l,index:d}=od(u);return l==="int"&&!e.int&&(l="int256"),l==="uint"&&!e.uint&&(l="uint256"),{name:f,type:l+(d||"")}}),s.set(c,new Set),r.set(c,[]),n.set(c,new Set)}),this.#e=JSON.stringify(i);for(let c in i){let f=new Set;for(let u of i[c]){z(!f.has(u.name),`duplicate variable name ${JSON.stringify(u.name)} in ${JSON.stringify(c)}`,"types",e),f.add(u.name);let l=od(u.type).base;z(l!==c,`circular type reference to ${JSON.stringify(l)}`,"types",e),!Ph(l)&&(z(r.has(l),`unknown type ${JSON.stringify(l)}`,"types",e),r.get(l).push(c),s.get(c).add(l))}}let o=Array.from(r.keys()).filter(c=>r.get(c).length===0);z(o.length!==0,"missing primary type","types",e),z(o.length===1,`ambiguous primary types or unused types: ${o.map(c=>JSON.stringify(c)).join(", ")}`,"types",e),Fe(this,{primaryType:o[0]});function a(c,f){z(!f.has(c),`circular type reference to ${JSON.stringify(c)}`,"types",e),f.add(c);for(let u of s.get(c))if(r.has(u)){a(u,f);for(let l of f)n.get(l).add(u)}f.delete(c)}a(this.primaryType,new Set);for(let[c,f]of n){let u=Array.from(f);u.sort(),this.#t.set(c,$b(c,i[c])+u.map(l=>$b(l,i[l])).join(""))}}getEncoder(e){let s=this.#r.get(e);return s||(s=this.#n(e),this.#r.set(e,s)),s}#n(e){{let n=Ph(e);if(n)return n}let s=od(e).array;if(s){let n=s.prefix,i=this.getEncoder(n);return o=>{z(s.count===-1||s.count===o.length,`array length mismatch; expected length ${s.count}`,"value",o);let a=o.map(i);return this.#t.has(n)&&(a=a.map(at)),at(Ct(a))}}let r=this.types[e];if(r){let n=bs(this.#t.get(e));return i=>{let o=r.map(({name:a,type:c})=>{let f=this.getEncoder(c)(i[a]);return this.#t.has(c)?at(f):f});return o.unshift(n),Ct(o)}}z(!1,`unknown type: ${e}`,"type",e)}encodeType(e){let s=this.#t.get(e);return z(s,`unknown type: ${JSON.stringify(e)}`,"name",e),s}encodeData(e,s){return this.getEncoder(e)(s)}hashStruct(e,s){return at(this.encodeData(e,s))}encode(e){return this.encodeData(this.primaryType,e)}hash(e){return this.hashStruct(this.primaryType,e)}_visit(e,s,r){if(Ph(e))return r(e,s);let n=od(e).array;if(n)return z(n.count===-1||n.count===s.length,`array length mismatch; expected length ${n.count}`,"value",s),s.map(o=>this._visit(n.prefix,o,r));let i=this.types[e];if(i)return i.reduce((o,{name:a,type:c})=>(o[a]=this._visit(c,s[a],r),o),{});z(!1,`unknown type: ${e}`,"type",e)}visit(e,s){return this._visit(this.primaryType,e,s)}static from(e){return new t(e)}static getPrimaryType(e){return t.from(e).primaryType}static hashStruct(e,s,r){return t.from(s).hashStruct(e,r)}static hashDomain(e){let s=[];for(let r in e){if(e[r]==null)continue;let n=Mb[r];z(n,`invalid typed-data domain key: ${JSON.stringify(r)}`,"domain",e),s.push({name:r,type:n})}return s.sort((r,n)=>Sh.indexOf(r.name)-Sh.indexOf(n.name)),t.hashStruct("EIP712Domain",{EIP712Domain:s},e)}static encode(e,s,r){return Ct(["0x1901",t.hashDomain(e),t.from(s).hash(r)])}static hash(e,s,r){return at(t.encode(e,s,r))}static async resolveNames(e,s,r,n){e=Object.assign({},e);for(let a in e)e[a]==null&&delete e[a];let i={};e.verifyingContract&&!gs(e.verifyingContract,20)&&(i[e.verifyingContract]="0x");let o=t.from(s);o.visit(r,(a,c)=>(a==="address"&&!gs(c,20)&&(i[c]="0x"),c));for(let a in i)i[a]=await n(a);return e.verifyingContract&&i[e.verifyingContract]&&(e.verifyingContract=i[e.verifyingContract]),r=o.visit(r,(a,c)=>a==="address"&&i[c]?i[c]:c),{domain:e,value:r}}static getPayload(e,s,r){t.hashDomain(e);let n={},i=[];Sh.forEach(c=>{let f=e[c];f!=null&&(n[c]=I_[c](f),i.push({name:c,type:Mb[c]}))});let o=t.from(s);s=o.types;let a=Object.assign({},s);return z(a.EIP712Domain==null,"types must not contain EIP712Domain type","types.EIP712Domain",s),a.EIP712Domain=i,o.encode(r),{types:a,domain:n,primaryType:o.primaryType,message:o.visit(r,(c,f)=>{if(c.match(/^bytes(\d*)/))return Pe(Ye(f));if(c.match(/^u?int/))return vt(f).toString();switch(c){case"address":return f.toLowerCase();case"bool":return!!f;case"string":return z(typeof f=="string","invalid string","value",f),f}z(!1,"unsupported type","type",c)})}}};function ad(t,e,s,r){return Th(Ga.hash(t,e,s),r)}function os(t){let e=new Set;return t.forEach(s=>e.add(s)),Object.freeze(e)}var B_="external public payable override",k_=os(B_.split(" ")),ty="constant external internal payable private public pure view override",T_=os(ty.split(" ")),sy="constructor error event fallback function receive struct",ry=os(sy.split(" ")),ny="calldata memory storage payable indexed",S_=os(ny.split(" ")),P_="tuple returns",C_=[sy,ny,P_,ty].join(" "),v_=os(C_.split(" ")),L_={"(":"OPEN_PAREN",")":"CLOSE_PAREN","[":"OPEN_BRACKET","]":"CLOSE_BRACKET",",":"COMMA","@":"AT"},O_=new RegExp("^(\\s*)"),N_=new RegExp("^([0-9]+)"),R_=new RegExp("^([a-zA-Z$_][a-zA-Z0-9$_]*)"),iy=new RegExp("^([a-zA-Z$_][a-zA-Z0-9$_]*)$"),oy=new RegExp("^(address|bool|bytes([0-9]*)|string|u?int([0-9]*))$"),er=class t{#e;#t;get offset(){return this.#e}get length(){return this.#t.length-this.#e}constructor(e){this.#e=0,this.#t=e.slice()}clone(){return new t(this.#t)}reset(){this.#e=0}#r(e=0,s=0){return new t(this.#t.slice(e,s).map(r=>Object.freeze(Object.assign({},r,{match:r.match-e,linkBack:r.linkBack-e,linkNext:r.linkNext-e}))))}popKeyword(e){let s=this.peek();if(s.type!=="KEYWORD"||!e.has(s.text))throw new Error(`expected keyword ${s.text}`);return this.pop().text}popType(e){if(this.peek().type!==e){let s=this.peek();throw new Error(`expected ${e}; got ${s.type} ${JSON.stringify(s.text)}`)}return this.pop().text}popParen(){let e=this.peek();if(e.type!=="OPEN_PAREN")throw new Error("bad start");let s=this.#r(this.#e+1,e.match+1);return this.#e=e.match+1,s}popParams(){let e=this.peek();if(e.type!=="OPEN_PAREN")throw new Error("bad start");let s=[];for(;this.#e<e.match-1;){let r=this.peek().linkNext;s.push(this.#r(this.#e+1,r)),this.#e=r}return this.#e=e.match+1,s}peek(){if(this.#e>=this.#t.length)throw new Error("out-of-bounds");return this.#t[this.#e]}peekKeyword(e){let s=this.peekType("KEYWORD");return s!=null&&e.has(s)?s:null}peekType(e){if(this.length===0)return null;let s=this.peek();return s.type===e?s.text:null}pop(){let e=this.peek();return this.#e++,e}toString(){let e=[];for(let s=this.#e;s<this.#t.length;s++){let r=this.#t[s];e.push(`${r.type}:${r.text}`)}return`<TokenString ${e.join(" ")}>`}};function Kn(t){let e=[],s=o=>{let a=i<t.length?JSON.stringify(t[i]):"$EOI";throw new Error(`invalid token ${a} at ${i}: ${o}`)},r=[],n=[],i=0;for(;i<t.length;){let o=t.substring(i),a=o.match(O_);a&&(i+=a[1].length,o=t.substring(i));let c={depth:r.length,linkBack:-1,linkNext:-1,match:-1,type:"",text:"",offset:i,value:-1};e.push(c);let f=L_[o[0]]||"";if(f){if(c.type=f,c.text=o[0],i++,f==="OPEN_PAREN")r.push(e.length-1),n.push(e.length-1);else if(f=="CLOSE_PAREN")r.length===0&&s("no matching open bracket"),c.match=r.pop(),e[c.match].match=e.length-1,c.depth--,c.linkBack=n.pop(),e[c.linkBack].linkNext=e.length-1;else if(f==="COMMA")c.linkBack=n.pop(),e[c.linkBack].linkNext=e.length-1,n.push(e.length-1);else if(f==="OPEN_BRACKET")c.type="BRACKET";else if(f==="CLOSE_BRACKET"){let u=e.pop().text;if(e.length>0&&e[e.length-1].type==="NUMBER"){let l=e.pop().text;u=l+u,e[e.length-1].value=ns(l)}if(e.length===0||e[e.length-1].type!=="BRACKET")throw new Error("missing opening bracket");e[e.length-1].text+=u}continue}if(a=o.match(R_),a){if(c.text=a[1],i+=c.text.length,v_.has(c.text)){c.type="KEYWORD";continue}if(c.text.match(oy)){c.type="TYPE";continue}c.type="ID";continue}if(a=o.match(N_),a){c.text=a[1],c.type="NUMBER",i+=c.text.length;continue}throw new Error(`unexpected token ${JSON.stringify(o[0])} at position ${i}`)}return new er(e.map(o=>Object.freeze(o)))}function Kb(t,e){let s=[];for(let r in e.keys())t.has(r)&&s.push(r);if(s.length>1)throw new Error(`conflicting types: ${s.join(", ")}`)}function cd(t,e){if(e.peekKeyword(ry)){let s=e.pop().text;if(s!==t)throw new Error(`expected ${t}, got ${s}`)}return e.popType("ID")}function Wr(t,e){let s=new Set;for(;;){let r=t.peekType("KEYWORD");if(r==null||e&&!e.has(r))break;if(t.pop(),s.has(r))throw new Error(`duplicate keywords: ${JSON.stringify(r)}`);s.add(r)}return Object.freeze(s)}function ay(t){let e=Wr(t,T_);return Kb(e,os("constant payable nonpayable".split(" "))),Kb(e,os("pure view payable nonpayable".split(" "))),e.has("view")?"view":e.has("pure")?"pure":e.has("payable")?"payable":e.has("nonpayable")?"nonpayable":e.has("constant")?"view":"nonpayable"}function jr(t,e){return t.popParams().map(s=>Bt.from(s,e))}function cy(t){if(t.peekType("AT")){if(t.pop(),t.peekType("NUMBER"))return vt(t.pop().text);throw new Error("invalid gas")}return null}function Ni(t){if(t.length)throw new Error(`unexpected tokens at offset ${t.offset}: ${t.toString()}`)}var G_=new RegExp(/^(.*)\[([0-9]*)\]$/);function jb(t){let e=t.match(oy);if(z(e,"invalid type","type",t),t==="uint")return"uint256";if(t==="int")return"int256";if(e[2]){let s=parseInt(e[2]);z(s!==0&&s<=32,"invalid bytes length","type",t)}else if(e[3]){let s=parseInt(e[3]);z(s!==0&&s<=256&&s%8===0,"invalid numeric width","type",t)}return t}var mt={},ys=Symbol.for("_ethers_internal"),Wb="_ParamTypeInternal",Yb="_ErrorInternal",Zb="_EventInternal",Jb="_ConstructorInternal",Xb="_FallbackInternal",Qb="_FunctionInternal",ey="_StructInternal",Bt=class t{name;type;baseType;indexed;components;arrayLength;arrayChildren;constructor(e,s,r,n,i,o,a,c){if(vn(e,mt,"ParamType"),Object.defineProperty(this,ys,{value:Wb}),o&&(o=Object.freeze(o.slice())),n==="array"){if(a==null||c==null)throw new Error("")}else if(a!=null||c!=null)throw new Error("");if(n==="tuple"){if(o==null)throw new Error("")}else if(o!=null)throw new Error("");Fe(this,{name:s,type:r,baseType:n,indexed:i,components:o,arrayLength:a,arrayChildren:c})}format(e){if(e==null&&(e="sighash"),e==="json"){let r=this.name||"";if(this.isArray()){let i=JSON.parse(this.arrayChildren.format("json"));return i.name=r,i.type+=`[${this.arrayLength<0?"":String(this.arrayLength)}]`,JSON.stringify(i)}let n={type:this.baseType==="tuple"?"tuple":this.type,name:r};return typeof this.indexed=="boolean"&&(n.indexed=this.indexed),this.isTuple()&&(n.components=this.components.map(i=>JSON.parse(i.format(e)))),JSON.stringify(n)}let s="";return this.isArray()?(s+=this.arrayChildren.format(e),s+=`[${this.arrayLength<0?"":String(this.arrayLength)}]`):this.isTuple()?s+="("+this.components.map(r=>r.format(e)).join(e==="full"?", ":",")+")":s+=this.type,e!=="sighash"&&(this.indexed===!0&&(s+=" indexed"),e==="full"&&this.name&&(s+=" "+this.name)),s}isArray(){return this.baseType==="array"}isTuple(){return this.baseType==="tuple"}isIndexable(){return this.indexed!=null}walk(e,s){if(this.isArray()){if(!Array.isArray(e))throw new Error("invalid array value");if(this.arrayLength!==-1&&e.length!==this.arrayLength)throw new Error("array is wrong length");let r=this;return e.map(n=>r.arrayChildren.walk(n,s))}if(this.isTuple()){if(!Array.isArray(e))throw new Error("invalid tuple value");if(e.length!==this.components.length)throw new Error("array is wrong length");let r=this;return e.map((n,i)=>r.components[i].walk(n,s))}return s(this.type,e)}#e(e,s,r,n){if(this.isArray()){if(!Array.isArray(s))throw new Error("invalid array value");if(this.arrayLength!==-1&&s.length!==this.arrayLength)throw new Error("array is wrong length");let o=this.arrayChildren,a=s.slice();a.forEach((c,f)=>{o.#e(e,c,r,u=>{a[f]=u})}),n(a);return}if(this.isTuple()){let o=this.components,a;if(Array.isArray(s))a=s.slice();else{if(s==null||typeof s!="object")throw new Error("invalid tuple value");a=o.map(c=>{if(!c.name)throw new Error("cannot use object value with unnamed components");if(!(c.name in s))throw new Error(`missing value for component ${c.name}`);return s[c.name]})}if(a.length!==this.components.length)throw new Error("array is wrong length");a.forEach((c,f)=>{o[f].#e(e,c,r,u=>{a[f]=u})}),n(a);return}let i=r(this.type,s);i.then?e.push((async function(){n(await i)})()):n(i)}async walkAsync(e,s){let r=[],n=[e];return this.#e(r,e,s,i=>{n[0]=i}),r.length&&await Promise.all(r),n[0]}static from(e,s){if(t.isParamType(e))return e;if(typeof e=="string")try{return t.from(Kn(e),s)}catch{z(!1,"invalid param type","obj",e)}else if(e instanceof er){let a="",c="",f=null;Wr(e,os(["tuple"])).has("tuple")||e.peekType("OPEN_PAREN")?(c="tuple",f=e.popParams().map(g=>t.from(g)),a=`tuple(${f.map(g=>g.format()).join(",")})`):(a=jb(e.popType("TYPE")),c=a);let u=null,l=null;for(;e.length&&e.peekType("BRACKET");){let g=e.pop();u=new t(mt,"",a,c,null,f,l,u),l=g.value,a+=g.text,c="array",f=null}let d=null;if(Wr(e,S_).has("indexed")){if(!s)throw new Error("");d=!0}let b=e.peekType("ID")?e.pop().text:"";if(e.length)throw new Error("leftover tokens");return new t(mt,b,a,c,d,f,l,u)}let r=e.name;z(!r||typeof r=="string"&&r.match(iy),"invalid name","obj.name",r);let n=e.indexed;n!=null&&(z(s,"parameter cannot be indexed","obj.indexed",e.indexed),n=!!n);let i=e.type,o=i.match(G_);if(o){let a=parseInt(o[2]||"-1"),c=t.from({type:o[1],components:e.components});return new t(mt,r||"",i,"array",n,null,a,c)}if(i==="tuple"||i.startsWith("tuple(")||i.startsWith("(")){let a=e.components!=null?e.components.map(f=>t.from(f)):null;return new t(mt,r||"",i,"tuple",n,a,null,null)}return i=jb(e.type),new t(mt,r||"",i,i,n,null,null,null)}static isParamType(e){return e&&e[ys]===Wb}},qn=class t{type;inputs;constructor(e,s,r){vn(e,mt,"Fragment"),r=Object.freeze(r.slice()),Fe(this,{type:s,inputs:r})}static from(e){if(typeof e=="string"){try{t.from(JSON.parse(e))}catch{}return t.from(Kn(e))}if(e instanceof er)switch(e.peekKeyword(ry)){case"constructor":return Vn.from(e);case"error":return Ss.from(e);case"event":return $n.from(e);case"fallback":case"receive":return Da.from(e);case"function":return zn.from(e);case"struct":return Uo.from(e)}else if(typeof e=="object"){switch(e.type){case"constructor":return Vn.from(e);case"error":return Ss.from(e);case"event":return $n.from(e);case"fallback":case"receive":return Da.from(e);case"function":return zn.from(e);case"struct":return Uo.from(e)}We(!1,`unsupported type: ${e.type}`,"UNSUPPORTED_OPERATION",{operation:"Fragment.from"})}z(!1,"unsupported frgament object","obj",e)}static isConstructor(e){return Vn.isFragment(e)}static isError(e){return Ss.isFragment(e)}static isEvent(e){return $n.isFragment(e)}static isFunction(e){return zn.isFragment(e)}static isStruct(e){return Uo.isFragment(e)}},Ri=class extends qn{name;constructor(e,s,r,n){super(e,s,n),z(typeof r=="string"&&r.match(iy),"invalid identifier","name",r),n=Object.freeze(n.slice()),Fe(this,{name:r})}};function Ua(t,e){return"("+e.map(s=>s.format(t)).join(t==="full"?", ":",")+")"}var Ss=class t extends Ri{constructor(e,s,r){super(e,"error",s,r),Object.defineProperty(this,ys,{value:Yb})}get selector(){return bs(this.format("sighash")).substring(0,10)}format(e){if(e==null&&(e="sighash"),e==="json")return JSON.stringify({type:"error",name:this.name,inputs:this.inputs.map(r=>JSON.parse(r.format(e)))});let s=[];return e!=="sighash"&&s.push("error"),s.push(this.name+Ua(e,this.inputs)),s.join(" ")}static from(e){if(t.isFragment(e))return e;if(typeof e=="string")return t.from(Kn(e));if(e instanceof er){let s=cd("error",e),r=jr(e);return Ni(e),new t(mt,s,r)}return new t(mt,e.name,e.inputs?e.inputs.map(Bt.from):[])}static isFragment(e){return e&&e[ys]===Yb}},$n=class t extends Ri{anonymous;constructor(e,s,r,n){super(e,"event",s,r),Object.defineProperty(this,ys,{value:Zb}),Fe(this,{anonymous:n})}get topicHash(){return bs(this.format("sighash"))}format(e){if(e==null&&(e="sighash"),e==="json")return JSON.stringify({type:"event",anonymous:this.anonymous,name:this.name,inputs:this.inputs.map(r=>JSON.parse(r.format(e)))});let s=[];return e!=="sighash"&&s.push("event"),s.push(this.name+Ua(e,this.inputs)),e!=="sighash"&&this.anonymous&&s.push("anonymous"),s.join(" ")}static getTopicHash(e,s){return s=(s||[]).map(n=>Bt.from(n)),new t(mt,e,s,!1).topicHash}static from(e){if(t.isFragment(e))return e;if(typeof e=="string")try{return t.from(Kn(e))}catch{z(!1,"invalid event fragment","obj",e)}else if(e instanceof er){let s=cd("event",e),r=jr(e,!0),n=!!Wr(e,os(["anonymous"])).has("anonymous");return Ni(e),new t(mt,s,r,n)}return new t(mt,e.name,e.inputs?e.inputs.map(s=>Bt.from(s,!0)):[],!!e.anonymous)}static isFragment(e){return e&&e[ys]===Zb}},Vn=class t extends qn{payable;gas;constructor(e,s,r,n,i){super(e,s,r),Object.defineProperty(this,ys,{value:Jb}),Fe(this,{payable:n,gas:i})}format(e){if(We(e!=null&&e!=="sighash","cannot format a constructor for sighash","UNSUPPORTED_OPERATION",{operation:"format(sighash)"}),e==="json")return JSON.stringify({type:"constructor",stateMutability:this.payable?"payable":"undefined",payable:this.payable,gas:this.gas!=null?this.gas:void 0,inputs:this.inputs.map(r=>JSON.parse(r.format(e)))});let s=[`constructor${Ua(e,this.inputs)}`];return this.payable&&s.push("payable"),this.gas!=null&&s.push(`@${this.gas.toString()}`),s.join(" ")}static from(e){if(t.isFragment(e))return e;if(typeof e=="string")try{return t.from(Kn(e))}catch{z(!1,"invalid constuctor fragment","obj",e)}else if(e instanceof er){Wr(e,os(["constructor"]));let s=jr(e),r=!!Wr(e,k_).has("payable"),n=cy(e);return Ni(e),new t(mt,"constructor",s,r,n)}return new t(mt,"constructor",e.inputs?e.inputs.map(Bt.from):[],!!e.payable,e.gas!=null?e.gas:null)}static isFragment(e){return e&&e[ys]===Jb}},Da=class t extends qn{payable;constructor(e,s,r){super(e,"fallback",s),Object.defineProperty(this,ys,{value:Xb}),Fe(this,{payable:r})}format(e){let s=this.inputs.length===0?"receive":"fallback";if(e==="json"){let r=this.payable?"payable":"nonpayable";return JSON.stringify({type:s,stateMutability:r})}return`${s}()${this.payable?" payable":""}`}static from(e){if(t.isFragment(e))return e;if(typeof e=="string")try{return t.from(Kn(e))}catch{z(!1,"invalid fallback fragment","obj",e)}else if(e instanceof er){let s=e.toString(),r=e.peekKeyword(os(["fallback","receive"]));if(z(r,"type must be fallback or receive","obj",s),e.popKeyword(os(["fallback","receive"]))==="receive"){let a=jr(e);return z(a.length===0,"receive cannot have arguments","obj.inputs",a),Wr(e,os(["payable"])),Ni(e),new t(mt,[],!0)}let i=jr(e);i.length?z(i.length===1&&i[0].type==="bytes","invalid fallback inputs","obj.inputs",i.map(a=>a.format("minimal")).join(", ")):i=[Bt.from("bytes")];let o=ay(e);if(z(o==="nonpayable"||o==="payable","fallback cannot be constants","obj.stateMutability",o),Wr(e,os(["returns"])).has("returns")){let a=jr(e);z(a.length===1&&a[0].type==="bytes","invalid fallback outputs","obj.outputs",a.map(c=>c.format("minimal")).join(", "))}return Ni(e),new t(mt,i,o==="payable")}if(e.type==="receive")return new t(mt,[],!0);if(e.type==="fallback"){let s=[Bt.from("bytes")],r=e.stateMutability==="payable";return new t(mt,s,r)}z(!1,"invalid fallback description","obj",e)}static isFragment(e){return e&&e[ys]===Xb}},zn=class t extends Ri{constant;outputs;stateMutability;payable;gas;constructor(e,s,r,n,i,o){super(e,"function",s,n),Object.defineProperty(this,ys,{value:Qb}),i=Object.freeze(i.slice()),Fe(this,{constant:r==="view"||r==="pure",gas:o,outputs:i,payable:r==="payable",stateMutability:r})}get selector(){return bs(this.format("sighash")).substring(0,10)}format(e){if(e==null&&(e="sighash"),e==="json")return JSON.stringify({type:"function",name:this.name,constant:this.constant,stateMutability:this.stateMutability!=="nonpayable"?this.stateMutability:void 0,payable:this.payable,gas:this.gas!=null?this.gas:void 0,inputs:this.inputs.map(r=>JSON.parse(r.format(e))),outputs:this.outputs.map(r=>JSON.parse(r.format(e)))});let s=[];return e!=="sighash"&&s.push("function"),s.push(this.name+Ua(e,this.inputs)),e!=="sighash"&&(this.stateMutability!=="nonpayable"&&s.push(this.stateMutability),this.outputs&&this.outputs.length&&(s.push("returns"),s.push(Ua(e,this.outputs))),this.gas!=null&&s.push(`@${this.gas.toString()}`)),s.join(" ")}static getSelector(e,s){return s=(s||[]).map(n=>Bt.from(n)),new t(mt,e,"view",s,[],null).selector}static from(e){if(t.isFragment(e))return e;if(typeof e=="string")try{return t.from(Kn(e))}catch{z(!1,"invalid function fragment","obj",e)}else if(e instanceof er){let r=cd("function",e),n=jr(e),i=ay(e),o=[];Wr(e,os(["returns"])).has("returns")&&(o=jr(e));let a=cy(e);return Ni(e),new t(mt,r,i,n,o,a)}let s=e.stateMutability;return s==null&&(s="payable",typeof e.constant=="boolean"?(s="view",e.constant||(s="payable",typeof e.payable=="boolean"&&!e.payable&&(s="nonpayable"))):typeof e.payable=="boolean"&&!e.payable&&(s="nonpayable")),new t(mt,e.name,s,e.inputs?e.inputs.map(Bt.from):[],e.outputs?e.outputs.map(Bt.from):[],e.gas!=null?e.gas:null)}static isFragment(e){return e&&e[ys]===Qb}},Uo=class t extends Ri{constructor(e,s,r){super(e,"struct",s,r),Object.defineProperty(this,ys,{value:ey})}format(){throw new Error("@TODO")}static from(e){if(typeof e=="string")try{return t.from(Kn(e))}catch{z(!1,"invalid struct fragment","obj",e)}else if(e instanceof er){let s=cd("struct",e),r=jr(e);return Ni(e),new t(mt,s,r)}return new t(mt,e.name,e.inputs?e.inputs.map(Bt.from):[])}static isFragment(e){return e&&e[ys]===ey}};var tr=new Map;tr.set(0,"GENERIC_PANIC");tr.set(1,"ASSERT_FALSE");tr.set(17,"OVERFLOW");tr.set(18,"DIVIDE_BY_ZERO");tr.set(33,"ENUM_RANGE_ERROR");tr.set(34,"BAD_STORAGE_DATA");tr.set(49,"STACK_UNDERFLOW");tr.set(50,"ARRAY_RANGE_ERROR");tr.set(65,"OUT_OF_MEMORY");tr.set(81,"UNINITIALIZED_FUNCTION_CALL");var U_=new RegExp(/^bytes([0-9]*)$/),D_=new RegExp(/^(u?int)([0-9]*)$/),Ch=null,fy=1024;function F_(t,e,s,r){let n="missing revert data",i=null,o=null,a=null;if(s){n="execution reverted";let f=Ye(s);if(s=Pe(s),f.length===0)n+=" (no data present; likely require(false) occurred",i="require(false)";else if(f.length%32!==4)n+=" (could not decode reason; invalid data length)";else if(Pe(f.slice(0,4))==="0x08c379a0")try{i=r.decode(["string"],f.slice(4))[0],a={signature:"Error(string)",name:"Error",args:[i]},n+=`: ${JSON.stringify(i)}`}catch{n+=" (could not decode reason; invalid string data)"}else if(Pe(f.slice(0,4))==="0x4e487b71")try{let u=Number(r.decode(["uint256"],f.slice(4))[0]);a={signature:"Panic(uint256)",name:"Panic",args:[u]},i=`Panic due to ${tr.get(u)||"UNKNOWN"}(${u})`,n+=`: ${i}`}catch{n+=" (could not decode panic code)"}else n+=" (unknown custom error)"}let c={to:e.to?is(e.to):null,data:e.data||"0x"};return e.from&&(c.from=is(e.from)),Lf(n,"CALL_EXCEPTION",{action:t,data:s,reason:i,transaction:c,invocation:o,revert:a})}var Yr=class t{#e(e){if(e.isArray())return new Qf(this.#e(e.arrayChildren),e.arrayLength,e.name);if(e.isTuple())return new Oi(e.components.map(r=>this.#e(r)),e.name);switch(e.baseType){case"address":return new Jf(e.name);case"bool":return new ed(e.name);case"string":return new id(e.name);case"bytes":return new td(e.name);case"":return new rd(e.name)}let s=e.type.match(D_);if(s){let r=parseInt(s[2]||"256");return z(r!==0&&r<=256&&r%8===0,"invalid "+s[1]+" bit length","param",e),new nd(r/8,s[1]==="int",e.name)}if(s=e.type.match(U_),s){let r=parseInt(s[1]);return z(r!==0&&r<=32,"invalid bytes length","param",e),new sd(r,e.name)}z(!1,"invalid type","type",e.type)}getDefaultValue(e){let s=e.map(n=>this.#e(Bt.from(n)));return new Oi(s,"_").defaultValue()}encode(e,s){ka(s.length,e.length,"types/values length mismatch");let r=e.map(o=>this.#e(Bt.from(o))),n=new Oi(r,"_"),i=new ki;return n.encode(i,s),i.data}decode(e,s,r){let n=e.map(o=>this.#e(Bt.from(o)));return new Oi(n,"_").decode(new Gf(s,r,fy))}static _setDefaultMaxInflation(e){z(typeof e=="number"&&Number.isInteger(e),"invalid defaultMaxInflation factor","value",e),fy=e}static defaultAbiCoder(){return Ch==null&&(Ch=new t),Ch}static getBuiltinCallException(e,s,r){return F_(e,s,r,t.defaultAbiCoder())}};var Fa=class{fragment;name;signature;topic;args;constructor(e,s,r){let n=e.name,i=e.format();Fe(this,{fragment:e,name:n,signature:i,topic:s,args:r})}},Ma=class{fragment;name;args;signature;selector;value;constructor(e,s,r,n){let i=e.name,o=e.format();Fe(this,{fragment:e,name:i,args:r,signature:o,selector:s,value:n})}},Ha=class{fragment;name;args;signature;selector;constructor(e,s,r){let n=e.name,i=e.format();Fe(this,{fragment:e,name:n,args:r,signature:i,selector:s})}},Do=class{hash;_isIndexed;static isIndexed(e){return!!(e&&e._isIndexed)}constructor(e){Fe(this,{hash:e,_isIndexed:!0})}},dy={0:"generic panic",1:"assert(false)",17:"arithmetic overflow",18:"division or modulo by zero",33:"enum overflow",34:"invalid encoded storage byte array accessed",49:"out-of-bounds array access; popping on an empty array",50:"out-of-bounds access of an array or bytesN",65:"out of memory",81:"uninitialized function"},uy={"0x08c379a0":{signature:"Error(string)",name:"Error",inputs:["string"],reason:t=>`reverted with reason string ${JSON.stringify(t)}`},"0x4e487b71":{signature:"Panic(uint256)",name:"Panic",inputs:["uint256"],reason:t=>{let e="unknown panic code";return t>=0&&t<=255&&dy[t.toString()]&&(e=dy[t.toString()]),`reverted with panic code 0x${t.toString(16)} (${e})`}}},Fo=class t{fragments;deploy;fallback;receive;#e;#t;#r;#n;constructor(e){let s=[];typeof e=="string"?s=JSON.parse(e):s=e,this.#r=new Map,this.#e=new Map,this.#t=new Map;let r=[];for(let o of s)try{r.push(qn.from(o))}catch(a){console.log(`[Warning] Invalid Fragment ${JSON.stringify(o)}:`,a.message)}Fe(this,{fragments:Object.freeze(r)});let n=null,i=!1;this.#n=this.getAbiCoder(),this.fragments.forEach((o,a)=>{let c;switch(o.type){case"constructor":if(this.deploy){console.log("duplicate definition - constructor");return}Fe(this,{deploy:o});return;case"fallback":o.inputs.length===0?i=!0:(z(!n||o.payable!==n.payable,"conflicting fallback fragments",`fragments[${a}]`,o),n=o,i=n.payable);return;case"function":c=this.#r;break;case"event":c=this.#t;break;case"error":c=this.#e;break;default:return}let f=o.format();c.has(f)||c.set(f,o)}),this.deploy||Fe(this,{deploy:Vn.from("constructor()")}),Fe(this,{fallback:n,receive:i})}format(e){let s=e?"minimal":"full";return this.fragments.map(n=>n.format(s))}formatJson(){let e=this.fragments.map(s=>s.format("json"));return JSON.stringify(e.map(s=>JSON.parse(s)))}getAbiCoder(){return Yr.defaultAbiCoder()}#u(e,s,r){if(gs(e)){let i=e.toLowerCase();for(let o of this.#r.values())if(i===o.selector)return o;return null}if(e.indexOf("(")===-1){let i=[];for(let[o,a]of this.#r)o.split("(")[0]===e&&i.push(a);if(s){let o=s.length>0?s[s.length-1]:null,a=s.length,c=!0;ht.isTyped(o)&&o.type==="overrides"&&(c=!1,a--);for(let f=i.length-1;f>=0;f--){let u=i[f].inputs.length;u!==a&&(!c||u!==a-1)&&i.splice(f,1)}for(let f=i.length-1;f>=0;f--){let u=i[f].inputs;for(let l=0;l<s.length;l++)if(ht.isTyped(s[l])){if(l>=u.length){if(s[l].type==="overrides")continue;i.splice(f,1);break}if(s[l].type!==u[l].baseType){i.splice(f,1);break}}}}if(i.length===1&&s&&s.length!==i[0].inputs.length){let o=s[s.length-1];(o==null||Array.isArray(o)||typeof o!="object")&&i.splice(0,1)}if(i.length===0)return null;if(i.length>1&&r){let o=i.map(a=>JSON.stringify(a.format())).join(", ");z(!1,`ambiguous function description (i.e. matches ${o})`,"key",e)}return i[0]}let n=this.#r.get(zn.from(e).format());return n||null}getFunctionName(e){let s=this.#u(e,null,!1);return z(s,"no matching function","key",e),s.name}hasFunction(e){return!!this.#u(e,null,!1)}getFunction(e,s){return this.#u(e,s||null,!0)}forEachFunction(e){let s=Array.from(this.#r.keys());s.sort((r,n)=>r.localeCompare(n));for(let r=0;r<s.length;r++){let n=s[r];e(this.#r.get(n),r)}}#p(e,s,r){if(gs(e)){let i=e.toLowerCase();for(let o of this.#t.values())if(i===o.topicHash)return o;return null}if(e.indexOf("(")===-1){let i=[];for(let[o,a]of this.#t)o.split("(")[0]===e&&i.push(a);if(s){for(let o=i.length-1;o>=0;o--)i[o].inputs.length<s.length&&i.splice(o,1);for(let o=i.length-1;o>=0;o--){let a=i[o].inputs;for(let c=0;c<s.length;c++)if(ht.isTyped(s[c])&&s[c].type!==a[c].baseType){i.splice(o,1);break}}}if(i.length===0)return null;if(i.length>1&&r){let o=i.map(a=>JSON.stringify(a.format())).join(", ");z(!1,`ambiguous event description (i.e. matches ${o})`,"key",e)}return i[0]}let n=this.#t.get($n.from(e).format());return n||null}getEventName(e){let s=this.#p(e,null,!1);return z(s,"no matching event","key",e),s.name}hasEvent(e){return!!this.#p(e,null,!1)}getEvent(e,s){return this.#p(e,s||null,!0)}forEachEvent(e){let s=Array.from(this.#t.keys());s.sort((r,n)=>r.localeCompare(n));for(let r=0;r<s.length;r++){let n=s[r];e(this.#t.get(n),r)}}getError(e,s){if(gs(e)){let n=e.toLowerCase();if(uy[n])return Ss.from(uy[n].signature);for(let i of this.#e.values())if(n===i.selector)return i;return null}if(e.indexOf("(")===-1){let n=[];for(let[i,o]of this.#e)i.split("(")[0]===e&&n.push(o);if(n.length===0)return e==="Error"?Ss.from("error Error(string)"):e==="Panic"?Ss.from("error Panic(uint256)"):null;if(n.length>1){let i=n.map(o=>JSON.stringify(o.format())).join(", ");z(!1,`ambiguous error description (i.e. ${i})`,"name",e)}return n[0]}if(e=Ss.from(e).format(),e==="Error(string)")return Ss.from("error Error(string)");if(e==="Panic(uint256)")return Ss.from("error Panic(uint256)");let r=this.#e.get(e);return r||null}forEachError(e){let s=Array.from(this.#e.keys());s.sort((r,n)=>r.localeCompare(n));for(let r=0;r<s.length;r++){let n=s[r];e(this.#e.get(n),r)}}_decodeParams(e,s){return this.#n.decode(e,s)}_encodeParams(e,s){return this.#n.encode(e,s)}encodeDeploy(e){return this._encodeParams(this.deploy.inputs,e||[])}decodeErrorResult(e,s){if(typeof e=="string"){let r=this.getError(e);z(r,"unknown error","fragment",e),e=r}return z(On(s,0,4)===e.selector,`data signature does not match error ${e.name}.`,"data",s),this._decodeParams(e.inputs,On(s,4))}encodeErrorResult(e,s){if(typeof e=="string"){let r=this.getError(e);z(r,"unknown error","fragment",e),e=r}return Ct([e.selector,this._encodeParams(e.inputs,s||[])])}decodeFunctionData(e,s){if(typeof e=="string"){let r=this.getFunction(e);z(r,"unknown function","fragment",e),e=r}return z(On(s,0,4)===e.selector,`data signature does not match function ${e.name}.`,"data",s),this._decodeParams(e.inputs,On(s,4))}encodeFunctionData(e,s){if(typeof e=="string"){let r=this.getFunction(e);z(r,"unknown function","fragment",e),e=r}return Ct([e.selector,this._encodeParams(e.inputs,s||[])])}decodeFunctionResult(e,s){if(typeof e=="string"){let i=this.getFunction(e);z(i,"unknown function","fragment",e),e=i}let r="invalid length for result data",n=bt(s);if(n.length%32===0)try{return this.#n.decode(e.outputs,n)}catch{r="could not decode result data"}We(!1,r,"BAD_DATA",{value:Pe(n),info:{method:e.name,signature:e.format()}})}makeError(e,s){let r=Ye(e,"data"),n=Yr.getBuiltinCallException("call",s,r);if(n.message.startsWith("execution reverted (unknown custom error)")){let a=Pe(r.slice(0,4)),c=this.getError(a);if(c)try{let f=this.#n.decode(c.inputs,r.slice(4));n.revert={name:c.name,signature:c.format(),args:f},n.reason=n.revert.signature,n.message=`execution reverted: ${n.reason}`}catch{n.message="execution reverted (coult not decode custom error)"}}let o=this.parseTransaction(s);return o&&(n.invocation={method:o.name,signature:o.signature,args:o.args}),n}encodeFunctionResult(e,s){if(typeof e=="string"){let r=this.getFunction(e);z(r,"unknown function","fragment",e),e=r}return Pe(this.#n.encode(e.outputs,s||[]))}encodeFilterTopics(e,s){if(typeof e=="string"){let i=this.getEvent(e);z(i,"unknown event","eventFragment",e),e=i}We(s.length<=e.inputs.length,`too many arguments for ${e.format()}`,"UNEXPECTED_ARGUMENT",{count:s.length,expectedCount:e.inputs.length});let r=[];e.anonymous||r.push(e.topicHash);let n=(i,o)=>i.type==="string"?bs(o):i.type==="bytes"?at(Pe(o)):(i.type==="bool"&&typeof o=="boolean"?o=o?"0x01":"0x00":i.type.match(/^u?int/)?o=Fs(o):i.type.match(/^bytes/)?o=rh(o,32):i.type==="address"&&this.#n.encode(["address"],[o]),Ii(Pe(o),32));for(s.forEach((i,o)=>{let a=e.inputs[o];if(!a.indexed){z(i==null,"cannot filter non-indexed parameters; must be null","contract."+a.name,i);return}i==null?r.push(null):a.baseType==="array"||a.baseType==="tuple"?z(!1,"filtering with tuples or arrays not supported","contract."+a.name,i):Array.isArray(i)?r.push(i.map(c=>n(a,c))):r.push(n(a,i))});r.length&&r[r.length-1]===null;)r.pop();return r}encodeEventLog(e,s){if(typeof e=="string"){let o=this.getEvent(e);z(o,"unknown event","eventFragment",e),e=o}let r=[],n=[],i=[];return e.anonymous||r.push(e.topicHash),z(s.length===e.inputs.length,"event arguments/values mismatch","values",s),e.inputs.forEach((o,a)=>{let c=s[a];if(o.indexed)if(o.type==="string")r.push(bs(c));else if(o.type==="bytes")r.push(at(c));else{if(o.baseType==="tuple"||o.baseType==="array")throw new Error("not implemented");r.push(this.#n.encode([o.type],[c]))}else n.push(o),i.push(c)}),{data:this.#n.encode(n,i),topics:r}}decodeEventLog(e,s,r){if(typeof e=="string"){let h=this.getEvent(e);z(h,"unknown event","eventFragment",e),e=h}if(r!=null&&!e.anonymous){let h=e.topicHash;z(gs(r[0],32)&&r[0].toLowerCase()===h,"fragment/topic mismatch","topics[0]",r[0]),r=r.slice(1)}let n=[],i=[],o=[];e.inputs.forEach((h,b)=>{h.indexed?h.type==="string"||h.type==="bytes"||h.baseType==="tuple"||h.baseType==="array"?(n.push(Bt.from({type:"bytes32",name:h.name})),o.push(!0)):(n.push(h),o.push(!1)):(i.push(h),o.push(!1))});let a=r!=null?this.#n.decode(n,Ct(r)):null,c=this.#n.decode(i,s,!0),f=[],u=[],l=0,d=0;return e.inputs.forEach((h,b)=>{let g=null;if(h.indexed)if(a==null)g=new Do(null);else if(o[b])g=new Do(a[d++]);else try{g=a[d++]}catch(y){g=y}else try{g=c[l++]}catch(y){g=y}f.push(g),u.push(h.name||null)}),Er.fromItems(f,u)}parseTransaction(e){let s=Ye(e.data,"tx.data"),r=vt(e.value!=null?e.value:0,"tx.value"),n=this.getFunction(Pe(s.slice(0,4)));if(!n)return null;let i=this.#n.decode(n.inputs,s.slice(4));return new Ma(n,n.selector,i,r)}parseCallResult(e){throw new Error("@TODO")}parseLog(e){let s=this.getEvent(e.topics[0]);return!s||s.anonymous?null:new Fa(s,s.topicHash,this.decodeEventLog(s,e.data,e.topics))}parseError(e){let s=Pe(e),r=this.getError(On(s,0,4));if(!r)return null;let n=this.#n.decode(r.inputs,On(s,4));return new Ha(r,r.selector,n)}static from(e){return e instanceof t?e:typeof e=="string"?new t(JSON.parse(e)):typeof e.formatJson=="function"?new t(e.formatJson()):typeof e.format=="function"?new t(e.format("json")):new t(e)}};return yy(M_);})();

/*
@noble/hashes 2.5.0
The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
@noble/curves 2.5.0
The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
@ethereumjs/rlp 10.1.3
Mozilla Public License Version 2.0
==================================

1. Definitions
--------------

1.1. "Contributor"
    means each individual or legal entity that creates, contributes to
    the creation of, or owns Covered Software.

1.2. "Contributor Version"
    means the combination of the Contributions of others (if any) used
    by a Contributor and that particular Contributor's Contribution.

1.3. "Contribution"
    means Covered Software of a particular Contributor.

1.4. "Covered Software"
    means Source Code Form to which the initial Contributor has attached
    the notice in Exhibit A, the Executable Form of such Source Code
    Form, and Modifications of such Source Code Form, in each case
    including portions thereof.

1.5. "Incompatible With Secondary Licenses"
    means

    (a) that the initial Contributor has attached the notice described
        in Exhibit B to the Covered Software; or

    (b) that the Covered Software was made available under the terms of
        version 1.1 or earlier of the License, but not also under the
        terms of a Secondary License.

1.6. "Executable Form"
    means any form of the work other than Source Code Form.

1.7. "Larger Work"
    means a work that combines Covered Software with other material, in 
    a separate file or files, that is not Covered Software.

1.8. "License"
    means this document.

1.9. "Licensable"
    means having the right to grant, to the maximum extent possible,
    whether at the time of the initial grant or subsequently, any and
    all of the rights conveyed by this License.

1.10. "Modifications"
    means any of the following:

    (a) any file in Source Code Form that results from an addition to,
        deletion from, or modification of the contents of Covered
        Software; or

    (b) any new file in Source Code Form that contains any Covered
        Software.

1.11. "Patent Claims" of a Contributor
    means any patent claim(s), including without limitation, method,
    process, and apparatus claims, in any patent Licensable by such
    Contributor that would be infringed, but for the grant of the
    License, by the making, using, selling, offering for sale, having
    made, import, or transfer of either its Contributions or its
    Contributor Version.

1.12. "Secondary License"
    means either the GNU General Public License, Version 2.0, the GNU
    Lesser General Public License, Version 2.1, the GNU Affero General
    Public License, Version 3.0, or any later versions of those
    licenses.

1.13. "Source Code Form"
    means the form of the work preferred for making modifications.

1.14. "You" (or "Your")
    means an individual or a legal entity exercising rights under this
    License. For legal entities, "You" includes any entity that
    controls, is controlled by, or is under common control with You. For
    purposes of this definition, "control" means (a) the power, direct
    or indirect, to cause the direction or management of such entity,
    whether by contract or otherwise, or (b) ownership of more than
    fifty percent (50%) of the outstanding shares or beneficial
    ownership of such entity.

2. License Grants and Conditions
--------------------------------

2.1. Grants

Each Contributor hereby grants You a world-wide, royalty-free,
non-exclusive license:

(a) under intellectual property rights (other than patent or trademark)
    Licensable by such Contributor to use, reproduce, make available,
    modify, display, perform, distribute, and otherwise exploit its
    Contributions, either on an unmodified basis, with Modifications, or
    as part of a Larger Work; and

(b) under Patent Claims of such Contributor to make, use, sell, offer
    for sale, have made, import, and otherwise transfer either its
    Contributions or its Contributor Version.

2.2. Effective Date

The licenses granted in Section 2.1 with respect to any Contribution
become effective for each Contribution on the date the Contributor first
distributes such Contribution.

2.3. Limitations on Grant Scope

The licenses granted in this Section 2 are the only rights granted under
this License. No additional rights or licenses will be implied from the
distribution or licensing of Covered Software under this License.
Notwithstanding Section 2.1(b) above, no patent license is granted by a
Contributor:

(a) for any code that a Contributor has removed from Covered Software;
    or

(b) for infringements caused by: (i) Your and any other third party's
    modifications of Covered Software, or (ii) the combination of its
    Contributions with other software (except as part of its Contributor
    Version); or

(c) under Patent Claims infringed by Covered Software in the absence of
    its Contributions.

This License does not grant any rights in the trademarks, service marks,
or logos of any Contributor (except as may be necessary to comply with
the notice requirements in Section 3.4).

2.4. Subsequent Licenses

No Contributor makes additional grants as a result of Your choice to
distribute the Covered Software under a subsequent version of this
License (see Section 10.2) or under the terms of a Secondary License (if
permitted under the terms of Section 3.3).

2.5. Representation

Each Contributor represents that the Contributor believes its
Contributions are its original creation(s) or it has sufficient rights
to grant the rights to its Contributions conveyed by this License.

2.6. Fair Use

This License is not intended to limit any rights You have under
applicable copyright doctrines of fair use, fair dealing, or other
equivalents.

2.7. Conditions

Sections 3.1, 3.2, 3.3, and 3.4 are conditions of the licenses granted
in Section 2.1.

3. Responsibilities
-------------------

3.1. Distribution of Source Form

All distribution of Covered Software in Source Code Form, including any
Modifications that You create or to which You contribute, must be under
the terms of this License. You must inform recipients that the Source
Code Form of the Covered Software is governed by the terms of this
License, and how they can obtain a copy of this License. You may not
attempt to alter or restrict the recipients' rights in the Source Code
Form.

3.2. Distribution of Executable Form

If You distribute Covered Software in Executable Form then:

(a) such Covered Software must also be made available in Source Code
    Form, as described in Section 3.1, and You must inform recipients of
    the Executable Form how they can obtain a copy of such Source Code
    Form by reasonable means in a timely manner, at a charge no more
    than the cost of distribution to the recipient; and

(b) You may distribute such Executable Form under the terms of this
    License, or sublicense it under different terms, provided that the
    license for the Executable Form does not attempt to limit or alter
    the recipients' rights in the Source Code Form under this License.

3.3. Distribution of a Larger Work

You may create and distribute a Larger Work under terms of Your choice,
provided that You also comply with the requirements of this License for
the Covered Software. If the Larger Work is a combination of Covered
Software with a work governed by one or more Secondary Licenses, and the
Covered Software is not Incompatible With Secondary Licenses, this
License permits You to additionally distribute such Covered Software
under the terms of such Secondary License(s), so that the recipient of
the Larger Work may, at their option, further distribute the Covered
Software under the terms of either this License or such Secondary
License(s).

3.4. Notices

You may not remove or alter the substance of any license notices
(including copyright notices, patent notices, disclaimers of warranty,
or limitations of liability) contained within the Source Code Form of
the Covered Software, except that You may alter any license notices to
the extent required to remedy known factual inaccuracies.

3.5. Application of Additional Terms

You may choose to offer, and to charge a fee for, warranty, support,
indemnity or liability obligations to one or more recipients of Covered
Software. However, You may do so only on Your own behalf, and not on
behalf of any Contributor. You must make it absolutely clear that any
such warranty, support, indemnity, or liability obligation is offered by
You alone, and You hereby agree to indemnify every Contributor for any
liability incurred by such Contributor as a result of warranty, support,
indemnity or liability terms You offer. You may include additional
disclaimers of warranty and limitations of liability specific to any
jurisdiction.

4. Inability to Comply Due to Statute or Regulation
---------------------------------------------------

If it is impossible for You to comply with any of the terms of this
License with respect to some or all of the Covered Software due to
statute, judicial order, or regulation then You must: (a) comply with
the terms of this License to the maximum extent possible; and (b)
describe the limitations and the code they affect. Such description must
be placed in a text file included with all distributions of the Covered
Software under this License. Except to the extent prohibited by statute
or regulation, such description must be sufficiently detailed for a
recipient of ordinary skill to be able to understand it.

5. Termination
--------------

5.1. The rights granted under this License will terminate automatically
if You fail to comply with any of its terms. However, if You become
compliant, then the rights granted under this License from a particular
Contributor are reinstated (a) provisionally, unless and until such
Contributor explicitly and finally terminates Your grants, and (b) on an
ongoing basis, if such Contributor fails to notify You of the
non-compliance by some reasonable means prior to 60 days after You have
come back into compliance. Moreover, Your grants from a particular
Contributor are reinstated on an ongoing basis if such Contributor
notifies You of the non-compliance by some reasonable means, this is the
first time You have received notice of non-compliance with this License
from such Contributor, and You become compliant prior to 30 days after
Your receipt of the notice.

5.2. If You initiate litigation against any entity by asserting a patent
infringement claim (excluding declaratory judgment actions,
counter-claims, and cross-claims) alleging that a Contributor Version
directly or indirectly infringes any patent, then the rights granted to
You by any and all Contributors for the Covered Software under Section
2.1 of this License shall terminate.

5.3. In the event of termination under Sections 5.1 or 5.2 above, all
end user license agreements (excluding distributors and resellers) which
have been validly granted by You or Your distributors under this License
prior to termination shall survive termination.

************************************************************************
*                                                                      *
*  6. Disclaimer of Warranty                                           *
*  -------------------------                                           *
*                                                                      *
*  Covered Software is provided under this License on an "as is"       *
*  basis, without warranty of any kind, either expressed, implied, or  *
*  statutory, including, without limitation, warranties that the       *
*  Covered Software is free of defects, merchantable, fit for a        *
*  particular purpose or non-infringing. The entire risk as to the     *
*  quality and performance of the Covered Software is with You.        *
*  Should any Covered Software prove defective in any respect, You     *
*  (not any Contributor) assume the cost of any necessary servicing,   *
*  repair, or correction. This disclaimer of warranty constitutes an   *
*  essential part of this License. No use of any Covered Software is   *
*  authorized under this License except under this disclaimer.         *
*                                                                      *
************************************************************************

************************************************************************
*                                                                      *
*  7. Limitation of Liability                                          *
*  --------------------------                                          *
*                                                                      *
*  Under no circumstances and under no legal theory, whether tort      *
*  (including negligence), contract, or otherwise, shall any           *
*  Contributor, or anyone who distributes Covered Software as          *
*  permitted above, be liable to You for any direct, indirect,         *
*  special, incidental, or consequential damages of any character      *
*  including, without limitation, damages for lost profits, loss of    *
*  goodwill, work stoppage, computer failure or malfunction, or any    *
*  and all other commercial damages or losses, even if such party      *
*  shall have been informed of the possibility of such damages. This   *
*  limitation of liability shall not apply to liability for death or   *
*  personal injury resulting from such party's negligence to the       *
*  extent applicable law prohibits such limitation. Some               *
*  jurisdictions do not allow the exclusion or limitation of           *
*  incidental or consequential damages, so this exclusion and          *
*  limitation may not apply to You.                                    *
*                                                                      *
************************************************************************

8. Litigation
-------------

Any litigation relating to this License may be brought only in the
courts of a jurisdiction where the defendant maintains its principal
place of business and such litigation shall be governed by laws of that
jurisdiction, without reference to its conflict-of-law provisions.
Nothing in this Section shall prevent a party's ability to bring
cross-claims or counter-claims.

9. Miscellaneous
----------------

This License represents the complete agreement concerning the subject
matter hereof. If any provision of this License is held to be
unenforceable, such provision shall be reformed only to the extent
necessary to make it enforceable. Any law or regulation which provides
that the language of a contract shall be construed against the drafter
shall not be used to construe this License against a Contributor.

10. Versions of the License
---------------------------

10.1. New Versions

Mozilla Foundation is the license steward. Except as provided in Section
10.3, no one other than the license steward has the right to modify or
publish new versions of this License. Each version will be given a
distinguishing version number.

10.2. Effect of New Versions

You may distribute the Covered Software under the terms of the version
of the License under which You originally received the Covered Software,
or under the terms of any subsequent version published by the license
steward.

10.3. Modified Versions

If you create software not governed by this License, and you want to
create a new license for such software, you may create and use a
modified version of this License if you rename the license and remove
any references to the name of the license steward (except to note that
such modified license differs from this License).

10.4. Distributing Source Code Form that is Incompatible With Secondary
Licenses

If You choose to distribute Source Code Form that is Incompatible With
Secondary Licenses under the terms of this version of the License, the
notice described in Exhibit B of this License must be attached.

Exhibit A - Source Code Form License Notice
-------------------------------------------

  This Source Code Form is subject to the terms of the Mozilla Public
  License, v. 2.0. If a copy of the MPL was not distributed with this
  file, You can obtain one at http://mozilla.org/MPL/2.0/.

If it is not possible or desirable to put the notice in a particular
file, then You may include the notice in a location (such as a LICENSE
file in a relevant directory) where a recipient would be likely to look
for such a notice.

You may add additional accurate notices of copyright ownership.

Exhibit B - "Incompatible With Secondary Licenses" Notice
---------------------------------------------------------

  This Source Code Form is "Incompatible With Secondary Licenses", as
  defined by the Mozilla Public License, v. 2.0.

@ethereumjs/util 10.1.3
Mozilla Public License Version 2.0
==================================

1. Definitions
--------------

1.1. "Contributor"
    means each individual or legal entity that creates, contributes to
    the creation of, or owns Covered Software.

1.2. "Contributor Version"
    means the combination of the Contributions of others (if any) used
    by a Contributor and that particular Contributor's Contribution.

1.3. "Contribution"
    means Covered Software of a particular Contributor.

1.4. "Covered Software"
    means Source Code Form to which the initial Contributor has attached
    the notice in Exhibit A, the Executable Form of such Source Code
    Form, and Modifications of such Source Code Form, in each case
    including portions thereof.

1.5. "Incompatible With Secondary Licenses"
    means

    (a) that the initial Contributor has attached the notice described
        in Exhibit B to the Covered Software; or

    (b) that the Covered Software was made available under the terms of
        version 1.1 or earlier of the License, but not also under the
        terms of a Secondary License.

1.6. "Executable Form"
    means any form of the work other than Source Code Form.

1.7. "Larger Work"
    means a work that combines Covered Software with other material, in
    a separate file or files, that is not Covered Software.

1.8. "License"
    means this document.

1.9. "Licensable"
    means having the right to grant, to the maximum extent possible,
    whether at the time of the initial grant or subsequently, any and
    all of the rights conveyed by this License.

1.10. "Modifications"
    means any of the following:

    (a) any file in Source Code Form that results from an addition to,
        deletion from, or modification of the contents of Covered
        Software; or

    (b) any new file in Source Code Form that contains any Covered
        Software.

1.11. "Patent Claims" of a Contributor
    means any patent claim(s), including without limitation, method,
    process, and apparatus claims, in any patent Licensable by such
    Contributor that would be infringed, but for the grant of the
    License, by the making, using, selling, offering for sale, having
    made, import, or transfer of either its Contributions or its
    Contributor Version.

1.12. "Secondary License"
    means either the GNU General Public License, Version 2.0, the GNU
    Lesser General Public License, Version 2.1, the GNU Affero General
    Public License, Version 3.0, or any later versions of those
    licenses.

1.13. "Source Code Form"
    means the form of the work preferred for making modifications.

1.14. "You" (or "Your")
    means an individual or a legal entity exercising rights under this
    License. For legal entities, "You" includes any entity that
    controls, is controlled by, or is under common control with You. For
    purposes of this definition, "control" means (a) the power, direct
    or indirect, to cause the direction or management of such entity,
    whether by contract or otherwise, or (b) ownership of more than
    fifty percent (50%) of the outstanding shares or beneficial
    ownership of such entity.

2. License Grants and Conditions
--------------------------------

2.1. Grants

Each Contributor hereby grants You a world-wide, royalty-free,
non-exclusive license:

(a) under intellectual property rights (other than patent or trademark)
    Licensable by such Contributor to use, reproduce, make available,
    modify, display, perform, distribute, and otherwise exploit its
    Contributions, either on an unmodified basis, with Modifications, or
    as part of a Larger Work; and

(b) under Patent Claims of such Contributor to make, use, sell, offer
    for sale, have made, import, and otherwise transfer either its
    Contributions or its Contributor Version.

2.2. Effective Date

The licenses granted in Section 2.1 with respect to any Contribution
become effective for each Contribution on the date the Contributor first
distributes such Contribution.

2.3. Limitations on Grant Scope

The licenses granted in this Section 2 are the only rights granted under
this License. No additional rights or licenses will be implied from the
distribution or licensing of Covered Software under this License.
Notwithstanding Section 2.1(b) above, no patent license is granted by a
Contributor:

(a) for any code that a Contributor has removed from Covered Software;
    or

(b) for infringements caused by: (i) Your and any other third party's
    modifications of Covered Software, or (ii) the combination of its
    Contributions with other software (except as part of its Contributor
    Version); or

(c) under Patent Claims infringed by Covered Software in the absence of
    its Contributions.

This License does not grant any rights in the trademarks, service marks,
or logos of any Contributor (except as may be necessary to comply with
the notice requirements in Section 3.4).

2.4. Subsequent Licenses

No Contributor makes additional grants as a result of Your choice to
distribute the Covered Software under a subsequent version of this
License (see Section 10.2) or under the terms of a Secondary License (if
permitted under the terms of Section 3.3).

2.5. Representation

Each Contributor represents that the Contributor believes its
Contributions are its original creation(s) or it has sufficient rights
to grant the rights to its Contributions conveyed by this License.

2.6. Fair Use

This License is not intended to limit any rights You have under
applicable copyright doctrines of fair use, fair dealing, or other
equivalents.

2.7. Conditions

Sections 3.1, 3.2, 3.3, and 3.4 are conditions of the licenses granted
in Section 2.1.

3. Responsibilities
-------------------

3.1. Distribution of Source Form

All distribution of Covered Software in Source Code Form, including any
Modifications that You create or to which You contribute, must be under
the terms of this License. You must inform recipients that the Source
Code Form of the Covered Software is governed by the terms of this
License, and how they can obtain a copy of this License. You may not
attempt to alter or restrict the recipients' rights in the Source Code
Form.

3.2. Distribution of Executable Form

If You distribute Covered Software in Executable Form then:

(a) such Covered Software must also be made available in Source Code
    Form, as described in Section 3.1, and You must inform recipients of
    the Executable Form how they can obtain a copy of such Source Code
    Form by reasonable means in a timely manner, at a charge no more
    than the cost of distribution to the recipient; and

(b) You may distribute such Executable Form under the terms of this
    License, or sublicense it under different terms, provided that the
    license for the Executable Form does not attempt to limit or alter
    the recipients' rights in the Source Code Form under this License.

3.3. Distribution of a Larger Work

You may create and distribute a Larger Work under terms of Your choice,
provided that You also comply with the requirements of this License for
the Covered Software. If the Larger Work is a combination of Covered
Software with a work governed by one or more Secondary Licenses, and the
Covered Software is not Incompatible With Secondary Licenses, this
License permits You to additionally distribute such Covered Software
under the terms of such Secondary License(s), so that the recipient of
the Larger Work may, at their option, further distribute the Covered
Software under the terms of either this License or such Secondary
License(s).

3.4. Notices

You may not remove or alter the substance of any license notices
(including copyright notices, patent notices, disclaimers of warranty,
or limitations of liability) contained within the Source Code Form of
the Covered Software, except that You may alter any license notices to
the extent required to remedy known factual inaccuracies.

3.5. Application of Additional Terms

You may choose to offer, and to charge a fee for, warranty, support,
indemnity or liability obligations to one or more recipients of Covered
Software. However, You may do so only on Your own behalf, and not on
behalf of any Contributor. You must make it absolutely clear that any
such warranty, support, indemnity, or liability obligation is offered by
You alone, and You hereby agree to indemnify every Contributor for any
liability incurred by such Contributor as a result of warranty, support,
indemnity or liability terms You offer. You may include additional
disclaimers of warranty and limitations of liability specific to any
jurisdiction.

4. Inability to Comply Due to Statute or Regulation
---------------------------------------------------

If it is impossible for You to comply with any of the terms of this
License with respect to some or all of the Covered Software due to
statute, judicial order, or regulation then You must: (a) comply with
the terms of this License to the maximum extent possible; and (b)
describe the limitations and the code they affect. Such description must
be placed in a text file included with all distributions of the Covered
Software under this License. Except to the extent prohibited by statute
or regulation, such description must be sufficiently detailed for a
recipient of ordinary skill to be able to understand it.

5. Termination
--------------

5.1. The rights granted under this License will terminate automatically
if You fail to comply with any of its terms. However, if You become
compliant, then the rights granted under this License from a particular
Contributor are reinstated (a) provisionally, unless and until such
Contributor explicitly and finally terminates Your grants, and (b) on an
ongoing basis, if such Contributor fails to notify You of the
non-compliance by some reasonable means prior to 60 days after You have
come back into compliance. Moreover, Your grants from a particular
Contributor are reinstated on an ongoing basis if such Contributor
notifies You of the non-compliance by some reasonable means, this is the
first time You have received notice of non-compliance with this License
from such Contributor, and You become compliant prior to 30 days after
Your receipt of the notice.

5.2. If You initiate litigation against any entity by asserting a patent
infringement claim (excluding declaratory judgment actions,
counter-claims, and cross-claims) alleging that a Contributor Version
directly or indirectly infringes any patent, then the rights granted to
You by any and all Contributors for the Covered Software under Section
2.1 of this License shall terminate.

5.3. In the event of termination under Sections 5.1 or 5.2 above, all
end user license agreements (excluding distributors and resellers) which
have been validly granted by You or Your distributors under this License
prior to termination shall survive termination.

************************************************************************
*                                                                      *
*  6. Disclaimer of Warranty                                           *
*  -------------------------                                           *
*                                                                      *
*  Covered Software is provided under this License on an "as is"       *
*  basis, without warranty of any kind, either expressed, implied, or  *
*  statutory, including, without limitation, warranties that the       *
*  Covered Software is free of defects, merchantable, fit for a        *
*  particular purpose or non-infringing. The entire risk as to the     *
*  quality and performance of the Covered Software is with You.        *
*  Should any Covered Software prove defective in any respect, You     *
*  (not any Contributor) assume the cost of any necessary servicing,   *
*  repair, or correction. This disclaimer of warranty constitutes an   *
*  essential part of this License. No use of any Covered Software is   *
*  authorized under this License except under this disclaimer.         *
*                                                                      *
************************************************************************

************************************************************************
*                                                                      *
*  7. Limitation of Liability                                          *
*  --------------------------                                          *
*                                                                      *
*  Under no circumstances and under no legal theory, whether tort      *
*  (including negligence), contract, or otherwise, shall any           *
*  Contributor, or anyone who distributes Covered Software as          *
*  permitted above, be liable to You for any direct, indirect,         *
*  special, incidental, or consequential damages of any character      *
*  including, without limitation, damages for lost profits, loss of    *
*  goodwill, work stoppage, computer failure or malfunction, or any    *
*  and all other commercial damages or losses, even if such party      *
*  shall have been informed of the possibility of such damages. This   *
*  limitation of liability shall not apply to liability for death or   *
*  personal injury resulting from such party's negligence to the       *
*  extent applicable law prohibits such limitation. Some               *
*  jurisdictions do not allow the exclusion or limitation of           *
*  incidental or consequential damages, so this exclusion and          *
*  limitation may not apply to You.                                    *
*                                                                      *
************************************************************************

8. Litigation
-------------

Any litigation relating to this License may be brought only in the
courts of a jurisdiction where the defendant maintains its principal
place of business and such litigation shall be governed by laws of that
jurisdiction, without reference to its conflict-of-law provisions.
Nothing in this Section shall prevent a party's ability to bring
cross-claims or counter-claims.

9. Miscellaneous
----------------

This License represents the complete agreement concerning the subject
matter hereof. If any provision of this License is held to be
unenforceable, such provision shall be reformed only to the extent
necessary to make it enforceable. Any law or regulation which provides
that the language of a contract shall be construed against the drafter
shall not be used to construe this License against a Contributor.

10. Versions of the License
---------------------------

10.1. New Versions

Mozilla Foundation is the license steward. Except as provided in Section
10.3, no one other than the license steward has the right to modify or
publish new versions of this License. Each version will be given a
distinguishing version number.

10.2. Effect of New Versions

You may distribute the Covered Software under the terms of the version
of the License under which You originally received the Covered Software,
or under the terms of any subsequent version published by the license
steward.

10.3. Modified Versions

If you create software not governed by this License, and you want to
create a new license for such software, you may create and use a
modified version of this License if you rename the license and remove
any references to the name of the license steward (except to note that
such modified license differs from this License).

10.4. Distributing Source Code Form that is Incompatible With Secondary
Licenses

If You choose to distribute Source Code Form that is Incompatible With
Secondary Licenses under the terms of this version of the License, the
notice described in Exhibit B of this License must be attached.

Exhibit A - Source Code Form License Notice
-------------------------------------------

  This Source Code Form is subject to the terms of the Mozilla Public
  License, v. 2.0. If a copy of the MPL was not distributed with this
  file, You can obtain one at http://mozilla.org/MPL/2.0/.

If it is not possible or desirable to put the notice in a particular
file, then You may include the notice in a location (such as a LICENSE
file in a relevant directory) where a recipient would be likely to look
for such a notice.

You may add additional accurate notices of copyright ownership.

Exhibit B - "Incompatible With Secondary Licenses" Notice
---------------------------------------------------------

  This Source Code Form is "Incompatible With Secondary Licenses", as
  defined by the Mozilla Public License, v. 2.0.

@ethereumjs/vm 10.1.3
Mozilla Public License Version 2.0
==================================

1. Definitions
--------------

1.1. "Contributor"
    means each individual or legal entity that creates, contributes to
    the creation of, or owns Covered Software.

1.2. "Contributor Version"
    means the combination of the Contributions of others (if any) used
    by a Contributor and that particular Contributor's Contribution.

1.3. "Contribution"
    means Covered Software of a particular Contributor.

1.4. "Covered Software"
    means Source Code Form to which the initial Contributor has attached
    the notice in Exhibit A, the Executable Form of such Source Code
    Form, and Modifications of such Source Code Form, in each case
    including portions thereof.

1.5. "Incompatible With Secondary Licenses"
    means

    (a) that the initial Contributor has attached the notice described
        in Exhibit B to the Covered Software; or

    (b) that the Covered Software was made available under the terms of
        version 1.1 or earlier of the License, but not also under the
        terms of a Secondary License.

1.6. "Executable Form"
    means any form of the work other than Source Code Form.

1.7. "Larger Work"
    means a work that combines Covered Software with other material, in 
    a separate file or files, that is not Covered Software.

1.8. "License"
    means this document.

1.9. "Licensable"
    means having the right to grant, to the maximum extent possible,
    whether at the time of the initial grant or subsequently, any and
    all of the rights conveyed by this License.

1.10. "Modifications"
    means any of the following:

    (a) any file in Source Code Form that results from an addition to,
        deletion from, or modification of the contents of Covered
        Software; or

    (b) any new file in Source Code Form that contains any Covered
        Software.

1.11. "Patent Claims" of a Contributor
    means any patent claim(s), including without limitation, method,
    process, and apparatus claims, in any patent Licensable by such
    Contributor that would be infringed, but for the grant of the
    License, by the making, using, selling, offering for sale, having
    made, import, or transfer of either its Contributions or its
    Contributor Version.

1.12. "Secondary License"
    means either the GNU General Public License, Version 2.0, the GNU
    Lesser General Public License, Version 2.1, the GNU Affero General
    Public License, Version 3.0, or any later versions of those
    licenses.

1.13. "Source Code Form"
    means the form of the work preferred for making modifications.

1.14. "You" (or "Your")
    means an individual or a legal entity exercising rights under this
    License. For legal entities, "You" includes any entity that
    controls, is controlled by, or is under common control with You. For
    purposes of this definition, "control" means (a) the power, direct
    or indirect, to cause the direction or management of such entity,
    whether by contract or otherwise, or (b) ownership of more than
    fifty percent (50%) of the outstanding shares or beneficial
    ownership of such entity.

2. License Grants and Conditions
--------------------------------

2.1. Grants

Each Contributor hereby grants You a world-wide, royalty-free,
non-exclusive license:

(a) under intellectual property rights (other than patent or trademark)
    Licensable by such Contributor to use, reproduce, make available,
    modify, display, perform, distribute, and otherwise exploit its
    Contributions, either on an unmodified basis, with Modifications, or
    as part of a Larger Work; and

(b) under Patent Claims of such Contributor to make, use, sell, offer
    for sale, have made, import, and otherwise transfer either its
    Contributions or its Contributor Version.

2.2. Effective Date

The licenses granted in Section 2.1 with respect to any Contribution
become effective for each Contribution on the date the Contributor first
distributes such Contribution.

2.3. Limitations on Grant Scope

The licenses granted in this Section 2 are the only rights granted under
this License. No additional rights or licenses will be implied from the
distribution or licensing of Covered Software under this License.
Notwithstanding Section 2.1(b) above, no patent license is granted by a
Contributor:

(a) for any code that a Contributor has removed from Covered Software;
    or

(b) for infringements caused by: (i) Your and any other third party's
    modifications of Covered Software, or (ii) the combination of its
    Contributions with other software (except as part of its Contributor
    Version); or

(c) under Patent Claims infringed by Covered Software in the absence of
    its Contributions.

This License does not grant any rights in the trademarks, service marks,
or logos of any Contributor (except as may be necessary to comply with
the notice requirements in Section 3.4).

2.4. Subsequent Licenses

No Contributor makes additional grants as a result of Your choice to
distribute the Covered Software under a subsequent version of this
License (see Section 10.2) or under the terms of a Secondary License (if
permitted under the terms of Section 3.3).

2.5. Representation

Each Contributor represents that the Contributor believes its
Contributions are its original creation(s) or it has sufficient rights
to grant the rights to its Contributions conveyed by this License.

2.6. Fair Use

This License is not intended to limit any rights You have under
applicable copyright doctrines of fair use, fair dealing, or other
equivalents.

2.7. Conditions

Sections 3.1, 3.2, 3.3, and 3.4 are conditions of the licenses granted
in Section 2.1.

3. Responsibilities
-------------------

3.1. Distribution of Source Form

All distribution of Covered Software in Source Code Form, including any
Modifications that You create or to which You contribute, must be under
the terms of this License. You must inform recipients that the Source
Code Form of the Covered Software is governed by the terms of this
License, and how they can obtain a copy of this License. You may not
attempt to alter or restrict the recipients' rights in the Source Code
Form.

3.2. Distribution of Executable Form

If You distribute Covered Software in Executable Form then:

(a) such Covered Software must also be made available in Source Code
    Form, as described in Section 3.1, and You must inform recipients of
    the Executable Form how they can obtain a copy of such Source Code
    Form by reasonable means in a timely manner, at a charge no more
    than the cost of distribution to the recipient; and

(b) You may distribute such Executable Form under the terms of this
    License, or sublicense it under different terms, provided that the
    license for the Executable Form does not attempt to limit or alter
    the recipients' rights in the Source Code Form under this License.

3.3. Distribution of a Larger Work

You may create and distribute a Larger Work under terms of Your choice,
provided that You also comply with the requirements of this License for
the Covered Software. If the Larger Work is a combination of Covered
Software with a work governed by one or more Secondary Licenses, and the
Covered Software is not Incompatible With Secondary Licenses, this
License permits You to additionally distribute such Covered Software
under the terms of such Secondary License(s), so that the recipient of
the Larger Work may, at their option, further distribute the Covered
Software under the terms of either this License or such Secondary
License(s).

3.4. Notices

You may not remove or alter the substance of any license notices
(including copyright notices, patent notices, disclaimers of warranty,
or limitations of liability) contained within the Source Code Form of
the Covered Software, except that You may alter any license notices to
the extent required to remedy known factual inaccuracies.

3.5. Application of Additional Terms

You may choose to offer, and to charge a fee for, warranty, support,
indemnity or liability obligations to one or more recipients of Covered
Software. However, You may do so only on Your own behalf, and not on
behalf of any Contributor. You must make it absolutely clear that any
such warranty, support, indemnity, or liability obligation is offered by
You alone, and You hereby agree to indemnify every Contributor for any
liability incurred by such Contributor as a result of warranty, support,
indemnity or liability terms You offer. You may include additional
disclaimers of warranty and limitations of liability specific to any
jurisdiction.

4. Inability to Comply Due to Statute or Regulation
---------------------------------------------------

If it is impossible for You to comply with any of the terms of this
License with respect to some or all of the Covered Software due to
statute, judicial order, or regulation then You must: (a) comply with
the terms of this License to the maximum extent possible; and (b)
describe the limitations and the code they affect. Such description must
be placed in a text file included with all distributions of the Covered
Software under this License. Except to the extent prohibited by statute
or regulation, such description must be sufficiently detailed for a
recipient of ordinary skill to be able to understand it.

5. Termination
--------------

5.1. The rights granted under this License will terminate automatically
if You fail to comply with any of its terms. However, if You become
compliant, then the rights granted under this License from a particular
Contributor are reinstated (a) provisionally, unless and until such
Contributor explicitly and finally terminates Your grants, and (b) on an
ongoing basis, if such Contributor fails to notify You of the
non-compliance by some reasonable means prior to 60 days after You have
come back into compliance. Moreover, Your grants from a particular
Contributor are reinstated on an ongoing basis if such Contributor
notifies You of the non-compliance by some reasonable means, this is the
first time You have received notice of non-compliance with this License
from such Contributor, and You become compliant prior to 30 days after
Your receipt of the notice.

5.2. If You initiate litigation against any entity by asserting a patent
infringement claim (excluding declaratory judgment actions,
counter-claims, and cross-claims) alleging that a Contributor Version
directly or indirectly infringes any patent, then the rights granted to
You by any and all Contributors for the Covered Software under Section
2.1 of this License shall terminate.

5.3. In the event of termination under Sections 5.1 or 5.2 above, all
end user license agreements (excluding distributors and resellers) which
have been validly granted by You or Your distributors under this License
prior to termination shall survive termination.

************************************************************************
*                                                                      *
*  6. Disclaimer of Warranty                                           *
*  -------------------------                                           *
*                                                                      *
*  Covered Software is provided under this License on an "as is"       *
*  basis, without warranty of any kind, either expressed, implied, or  *
*  statutory, including, without limitation, warranties that the       *
*  Covered Software is free of defects, merchantable, fit for a        *
*  particular purpose or non-infringing. The entire risk as to the     *
*  quality and performance of the Covered Software is with You.        *
*  Should any Covered Software prove defective in any respect, You     *
*  (not any Contributor) assume the cost of any necessary servicing,   *
*  repair, or correction. This disclaimer of warranty constitutes an   *
*  essential part of this License. No use of any Covered Software is   *
*  authorized under this License except under this disclaimer.         *
*                                                                      *
************************************************************************

************************************************************************
*                                                                      *
*  7. Limitation of Liability                                          *
*  --------------------------                                          *
*                                                                      *
*  Under no circumstances and under no legal theory, whether tort      *
*  (including negligence), contract, or otherwise, shall any           *
*  Contributor, or anyone who distributes Covered Software as          *
*  permitted above, be liable to You for any direct, indirect,         *
*  special, incidental, or consequential damages of any character      *
*  including, without limitation, damages for lost profits, loss of    *
*  goodwill, work stoppage, computer failure or malfunction, or any    *
*  and all other commercial damages or losses, even if such party      *
*  shall have been informed of the possibility of such damages. This   *
*  limitation of liability shall not apply to liability for death or   *
*  personal injury resulting from such party's negligence to the       *
*  extent applicable law prohibits such limitation. Some               *
*  jurisdictions do not allow the exclusion or limitation of           *
*  incidental or consequential damages, so this exclusion and          *
*  limitation may not apply to You.                                    *
*                                                                      *
************************************************************************

8. Litigation
-------------

Any litigation relating to this License may be brought only in the
courts of a jurisdiction where the defendant maintains its principal
place of business and such litigation shall be governed by laws of that
jurisdiction, without reference to its conflict-of-law provisions.
Nothing in this Section shall prevent a party's ability to bring
cross-claims or counter-claims.

9. Miscellaneous
----------------

This License represents the complete agreement concerning the subject
matter hereof. If any provision of this License is held to be
unenforceable, such provision shall be reformed only to the extent
necessary to make it enforceable. Any law or regulation which provides
that the language of a contract shall be construed against the drafter
shall not be used to construe this License against a Contributor.

10. Versions of the License
---------------------------

10.1. New Versions

Mozilla Foundation is the license steward. Except as provided in Section
10.3, no one other than the license steward has the right to modify or
publish new versions of this License. Each version will be given a
distinguishing version number.

10.2. Effect of New Versions

You may distribute the Covered Software under the terms of the version
of the License under which You originally received the Covered Software,
or under the terms of any subsequent version published by the license
steward.

10.3. Modified Versions

If you create software not governed by this License, and you want to
create a new license for such software, you may create and use a
modified version of this License if you rename the license and remove
any references to the name of the license steward (except to note that
such modified license differs from this License).

10.4. Distributing Source Code Form that is Incompatible With Secondary
Licenses

If You choose to distribute Source Code Form that is Incompatible With
Secondary Licenses under the terms of this version of the License, the
notice described in Exhibit B of this License must be attached.

Exhibit A - Source Code Form License Notice
-------------------------------------------

  This Source Code Form is subject to the terms of the Mozilla Public
  License, v. 2.0. If a copy of the MPL was not distributed with this
  file, You can obtain one at http://mozilla.org/MPL/2.0/.

If it is not possible or desirable to put the notice in a particular
file, then You may include the notice in a location (such as a LICENSE
file in a relevant directory) where a recipient would be likely to look
for such a notice.

You may add additional accurate notices of copyright ownership.

Exhibit B - "Incompatible With Secondary Licenses" Notice
---------------------------------------------------------

  This Source Code Form is "Incompatible With Secondary Licenses", as
  defined by the Mozilla Public License, v. 2.0.

@ethereumjs/common 10.1.3
The MIT License (MIT)

Copyright (c) 2015 

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


eventemitter3 5.0.4
The MIT License (MIT)

Copyright (c) 2014 Arnout Kazemier

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

@ethereumjs/mpt 10.1.3

lru-cache 11.0.2
The ISC License

Copyright (c) 2010-2023 Isaac Z. Schlueter and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR
IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

ms 2.1.3
The MIT License (MIT)

Copyright (c) 2020 Vercel, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

debug 4.4.3
(The MIT License)

Copyright (c) 2014-2017 TJ Holowaychuk <tj@vision-media.ca>
Copyright (c) 2018-2021 Josh Junon

Permission is hereby granted, free of charge, to any person obtaining a copy of this software
and associated documentation files (the 'Software'), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial
portions of the Software.

THE SOFTWARE IS PROVIDED 'AS IS', WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.


@ethereumjs/tx 10.1.3
Mozilla Public License Version 2.0
==================================

1. Definitions
--------------

1.1. "Contributor"
    means each individual or legal entity that creates, contributes to
    the creation of, or owns Covered Software.

1.2. "Contributor Version"
    means the combination of the Contributions of others (if any) used
    by a Contributor and that particular Contributor's Contribution.

1.3. "Contribution"
    means Covered Software of a particular Contributor.

1.4. "Covered Software"
    means Source Code Form to which the initial Contributor has attached
    the notice in Exhibit A, the Executable Form of such Source Code
    Form, and Modifications of such Source Code Form, in each case
    including portions thereof.

1.5. "Incompatible With Secondary Licenses"
    means

    (a) that the initial Contributor has attached the notice described
        in Exhibit B to the Covered Software; or

    (b) that the Covered Software was made available under the terms of
        version 1.1 or earlier of the License, but not also under the
        terms of a Secondary License.

1.6. "Executable Form"
    means any form of the work other than Source Code Form.

1.7. "Larger Work"
    means a work that combines Covered Software with other material, in 
    a separate file or files, that is not Covered Software.

1.8. "License"
    means this document.

1.9. "Licensable"
    means having the right to grant, to the maximum extent possible,
    whether at the time of the initial grant or subsequently, any and
    all of the rights conveyed by this License.

1.10. "Modifications"
    means any of the following:

    (a) any file in Source Code Form that results from an addition to,
        deletion from, or modification of the contents of Covered
        Software; or

    (b) any new file in Source Code Form that contains any Covered
        Software.

1.11. "Patent Claims" of a Contributor
    means any patent claim(s), including without limitation, method,
    process, and apparatus claims, in any patent Licensable by such
    Contributor that would be infringed, but for the grant of the
    License, by the making, using, selling, offering for sale, having
    made, import, or transfer of either its Contributions or its
    Contributor Version.

1.12. "Secondary License"
    means either the GNU General Public License, Version 2.0, the GNU
    Lesser General Public License, Version 2.1, the GNU Affero General
    Public License, Version 3.0, or any later versions of those
    licenses.

1.13. "Source Code Form"
    means the form of the work preferred for making modifications.

1.14. "You" (or "Your")
    means an individual or a legal entity exercising rights under this
    License. For legal entities, "You" includes any entity that
    controls, is controlled by, or is under common control with You. For
    purposes of this definition, "control" means (a) the power, direct
    or indirect, to cause the direction or management of such entity,
    whether by contract or otherwise, or (b) ownership of more than
    fifty percent (50%) of the outstanding shares or beneficial
    ownership of such entity.

2. License Grants and Conditions
--------------------------------

2.1. Grants

Each Contributor hereby grants You a world-wide, royalty-free,
non-exclusive license:

(a) under intellectual property rights (other than patent or trademark)
    Licensable by such Contributor to use, reproduce, make available,
    modify, display, perform, distribute, and otherwise exploit its
    Contributions, either on an unmodified basis, with Modifications, or
    as part of a Larger Work; and

(b) under Patent Claims of such Contributor to make, use, sell, offer
    for sale, have made, import, and otherwise transfer either its
    Contributions or its Contributor Version.

2.2. Effective Date

The licenses granted in Section 2.1 with respect to any Contribution
become effective for each Contribution on the date the Contributor first
distributes such Contribution.

2.3. Limitations on Grant Scope

The licenses granted in this Section 2 are the only rights granted under
this License. No additional rights or licenses will be implied from the
distribution or licensing of Covered Software under this License.
Notwithstanding Section 2.1(b) above, no patent license is granted by a
Contributor:

(a) for any code that a Contributor has removed from Covered Software;
    or

(b) for infringements caused by: (i) Your and any other third party's
    modifications of Covered Software, or (ii) the combination of its
    Contributions with other software (except as part of its Contributor
    Version); or

(c) under Patent Claims infringed by Covered Software in the absence of
    its Contributions.

This License does not grant any rights in the trademarks, service marks,
or logos of any Contributor (except as may be necessary to comply with
the notice requirements in Section 3.4).

2.4. Subsequent Licenses

No Contributor makes additional grants as a result of Your choice to
distribute the Covered Software under a subsequent version of this
License (see Section 10.2) or under the terms of a Secondary License (if
permitted under the terms of Section 3.3).

2.5. Representation

Each Contributor represents that the Contributor believes its
Contributions are its original creation(s) or it has sufficient rights
to grant the rights to its Contributions conveyed by this License.

2.6. Fair Use

This License is not intended to limit any rights You have under
applicable copyright doctrines of fair use, fair dealing, or other
equivalents.

2.7. Conditions

Sections 3.1, 3.2, 3.3, and 3.4 are conditions of the licenses granted
in Section 2.1.

3. Responsibilities
-------------------

3.1. Distribution of Source Form

All distribution of Covered Software in Source Code Form, including any
Modifications that You create or to which You contribute, must be under
the terms of this License. You must inform recipients that the Source
Code Form of the Covered Software is governed by the terms of this
License, and how they can obtain a copy of this License. You may not
attempt to alter or restrict the recipients' rights in the Source Code
Form.

3.2. Distribution of Executable Form

If You distribute Covered Software in Executable Form then:

(a) such Covered Software must also be made available in Source Code
    Form, as described in Section 3.1, and You must inform recipients of
    the Executable Form how they can obtain a copy of such Source Code
    Form by reasonable means in a timely manner, at a charge no more
    than the cost of distribution to the recipient; and

(b) You may distribute such Executable Form under the terms of this
    License, or sublicense it under different terms, provided that the
    license for the Executable Form does not attempt to limit or alter
    the recipients' rights in the Source Code Form under this License.

3.3. Distribution of a Larger Work

You may create and distribute a Larger Work under terms of Your choice,
provided that You also comply with the requirements of this License for
the Covered Software. If the Larger Work is a combination of Covered
Software with a work governed by one or more Secondary Licenses, and the
Covered Software is not Incompatible With Secondary Licenses, this
License permits You to additionally distribute such Covered Software
under the terms of such Secondary License(s), so that the recipient of
the Larger Work may, at their option, further distribute the Covered
Software under the terms of either this License or such Secondary
License(s).

3.4. Notices

You may not remove or alter the substance of any license notices
(including copyright notices, patent notices, disclaimers of warranty,
or limitations of liability) contained within the Source Code Form of
the Covered Software, except that You may alter any license notices to
the extent required to remedy known factual inaccuracies.

3.5. Application of Additional Terms

You may choose to offer, and to charge a fee for, warranty, support,
indemnity or liability obligations to one or more recipients of Covered
Software. However, You may do so only on Your own behalf, and not on
behalf of any Contributor. You must make it absolutely clear that any
such warranty, support, indemnity, or liability obligation is offered by
You alone, and You hereby agree to indemnify every Contributor for any
liability incurred by such Contributor as a result of warranty, support,
indemnity or liability terms You offer. You may include additional
disclaimers of warranty and limitations of liability specific to any
jurisdiction.

4. Inability to Comply Due to Statute or Regulation
---------------------------------------------------

If it is impossible for You to comply with any of the terms of this
License with respect to some or all of the Covered Software due to
statute, judicial order, or regulation then You must: (a) comply with
the terms of this License to the maximum extent possible; and (b)
describe the limitations and the code they affect. Such description must
be placed in a text file included with all distributions of the Covered
Software under this License. Except to the extent prohibited by statute
or regulation, such description must be sufficiently detailed for a
recipient of ordinary skill to be able to understand it.

5. Termination
--------------

5.1. The rights granted under this License will terminate automatically
if You fail to comply with any of its terms. However, if You become
compliant, then the rights granted under this License from a particular
Contributor are reinstated (a) provisionally, unless and until such
Contributor explicitly and finally terminates Your grants, and (b) on an
ongoing basis, if such Contributor fails to notify You of the
non-compliance by some reasonable means prior to 60 days after You have
come back into compliance. Moreover, Your grants from a particular
Contributor are reinstated on an ongoing basis if such Contributor
notifies You of the non-compliance by some reasonable means, this is the
first time You have received notice of non-compliance with this License
from such Contributor, and You become compliant prior to 30 days after
Your receipt of the notice.

5.2. If You initiate litigation against any entity by asserting a patent
infringement claim (excluding declaratory judgment actions,
counter-claims, and cross-claims) alleging that a Contributor Version
directly or indirectly infringes any patent, then the rights granted to
You by any and all Contributors for the Covered Software under Section
2.1 of this License shall terminate.

5.3. In the event of termination under Sections 5.1 or 5.2 above, all
end user license agreements (excluding distributors and resellers) which
have been validly granted by You or Your distributors under this License
prior to termination shall survive termination.

************************************************************************
*                                                                      *
*  6. Disclaimer of Warranty                                           *
*  -------------------------                                           *
*                                                                      *
*  Covered Software is provided under this License on an "as is"       *
*  basis, without warranty of any kind, either expressed, implied, or  *
*  statutory, including, without limitation, warranties that the       *
*  Covered Software is free of defects, merchantable, fit for a        *
*  particular purpose or non-infringing. The entire risk as to the     *
*  quality and performance of the Covered Software is with You.        *
*  Should any Covered Software prove defective in any respect, You     *
*  (not any Contributor) assume the cost of any necessary servicing,   *
*  repair, or correction. This disclaimer of warranty constitutes an   *
*  essential part of this License. No use of any Covered Software is   *
*  authorized under this License except under this disclaimer.         *
*                                                                      *
************************************************************************

************************************************************************
*                                                                      *
*  7. Limitation of Liability                                          *
*  --------------------------                                          *
*                                                                      *
*  Under no circumstances and under no legal theory, whether tort      *
*  (including negligence), contract, or otherwise, shall any           *
*  Contributor, or anyone who distributes Covered Software as          *
*  permitted above, be liable to You for any direct, indirect,         *
*  special, incidental, or consequential damages of any character      *
*  including, without limitation, damages for lost profits, loss of    *
*  goodwill, work stoppage, computer failure or malfunction, or any    *
*  and all other commercial damages or losses, even if such party      *
*  shall have been informed of the possibility of such damages. This   *
*  limitation of liability shall not apply to liability for death or   *
*  personal injury resulting from such party's negligence to the       *
*  extent applicable law prohibits such limitation. Some               *
*  jurisdictions do not allow the exclusion or limitation of           *
*  incidental or consequential damages, so this exclusion and          *
*  limitation may not apply to You.                                    *
*                                                                      *
************************************************************************

8. Litigation
-------------

Any litigation relating to this License may be brought only in the
courts of a jurisdiction where the defendant maintains its principal
place of business and such litigation shall be governed by laws of that
jurisdiction, without reference to its conflict-of-law provisions.
Nothing in this Section shall prevent a party's ability to bring
cross-claims or counter-claims.

9. Miscellaneous
----------------

This License represents the complete agreement concerning the subject
matter hereof. If any provision of this License is held to be
unenforceable, such provision shall be reformed only to the extent
necessary to make it enforceable. Any law or regulation which provides
that the language of a contract shall be construed against the drafter
shall not be used to construe this License against a Contributor.

10. Versions of the License
---------------------------

10.1. New Versions

Mozilla Foundation is the license steward. Except as provided in Section
10.3, no one other than the license steward has the right to modify or
publish new versions of this License. Each version will be given a
distinguishing version number.

10.2. Effect of New Versions

You may distribute the Covered Software under the terms of the version
of the License under which You originally received the Covered Software,
or under the terms of any subsequent version published by the license
steward.

10.3. Modified Versions

If you create software not governed by this License, and you want to
create a new license for such software, you may create and use a
modified version of this License if you rename the license and remove
any references to the name of the license steward (except to note that
such modified license differs from this License).

10.4. Distributing Source Code Form that is Incompatible With Secondary
Licenses

If You choose to distribute Source Code Form that is Incompatible With
Secondary Licenses under the terms of this version of the License, the
notice described in Exhibit B of this License must be attached.

Exhibit A - Source Code Form License Notice
-------------------------------------------

  This Source Code Form is subject to the terms of the Mozilla Public
  License, v. 2.0. If a copy of the MPL was not distributed with this
  file, You can obtain one at http://mozilla.org/MPL/2.0/.

If it is not possible or desirable to put the notice in a particular
file, then You may include the notice in a location (such as a LICENSE
file in a relevant directory) where a recipient would be likely to look
for such a notice.

You may add additional accurate notices of copyright ownership.

Exhibit B - "Incompatible With Secondary Licenses" Notice
---------------------------------------------------------

  This Source Code Form is "Incompatible With Secondary Licenses", as
  defined by the Mozilla Public License, v. 2.0.

@ethereumjs/block 10.1.3
Mozilla Public License Version 2.0
==================================

1. Definitions
--------------

1.1. "Contributor"
    means each individual or legal entity that creates, contributes to
    the creation of, or owns Covered Software.

1.2. "Contributor Version"
    means the combination of the Contributions of others (if any) used
    by a Contributor and that particular Contributor's Contribution.

1.3. "Contribution"
    means Covered Software of a particular Contributor.

1.4. "Covered Software"
    means Source Code Form to which the initial Contributor has attached
    the notice in Exhibit A, the Executable Form of such Source Code
    Form, and Modifications of such Source Code Form, in each case
    including portions thereof.

1.5. "Incompatible With Secondary Licenses"
    means

    (a) that the initial Contributor has attached the notice described
        in Exhibit B to the Covered Software; or

    (b) that the Covered Software was made available under the terms of
        version 1.1 or earlier of the License, but not also under the
        terms of a Secondary License.

1.6. "Executable Form"
    means any form of the work other than Source Code Form.

1.7. "Larger Work"
    means a work that combines Covered Software with other material, in
    a separate file or files, that is not Covered Software.

1.8. "License"
    means this document.

1.9. "Licensable"
    means having the right to grant, to the maximum extent possible,
    whether at the time of the initial grant or subsequently, any and
    all of the rights conveyed by this License.

1.10. "Modifications"
    means any of the following:

    (a) any file in Source Code Form that results from an addition to,
        deletion from, or modification of the contents of Covered
        Software; or

    (b) any new file in Source Code Form that contains any Covered
        Software.

1.11. "Patent Claims" of a Contributor
    means any patent claim(s), including without limitation, method,
    process, and apparatus claims, in any patent Licensable by such
    Contributor that would be infringed, but for the grant of the
    License, by the making, using, selling, offering for sale, having
    made, import, or transfer of either its Contributions or its
    Contributor Version.

1.12. "Secondary License"
    means either the GNU General Public License, Version 2.0, the GNU
    Lesser General Public License, Version 2.1, the GNU Affero General
    Public License, Version 3.0, or any later versions of those
    licenses.

1.13. "Source Code Form"
    means the form of the work preferred for making modifications.

1.14. "You" (or "Your")
    means an individual or a legal entity exercising rights under this
    License. For legal entities, "You" includes any entity that
    controls, is controlled by, or is under common control with You. For
    purposes of this definition, "control" means (a) the power, direct
    or indirect, to cause the direction or management of such entity,
    whether by contract or otherwise, or (b) ownership of more than
    fifty percent (50%) of the outstanding shares or beneficial
    ownership of such entity.

2. License Grants and Conditions
--------------------------------

2.1. Grants

Each Contributor hereby grants You a world-wide, royalty-free,
non-exclusive license:

(a) under intellectual property rights (other than patent or trademark)
    Licensable by such Contributor to use, reproduce, make available,
    modify, display, perform, distribute, and otherwise exploit its
    Contributions, either on an unmodified basis, with Modifications, or
    as part of a Larger Work; and

(b) under Patent Claims of such Contributor to make, use, sell, offer
    for sale, have made, import, and otherwise transfer either its
    Contributions or its Contributor Version.

2.2. Effective Date

The licenses granted in Section 2.1 with respect to any Contribution
become effective for each Contribution on the date the Contributor first
distributes such Contribution.

2.3. Limitations on Grant Scope

The licenses granted in this Section 2 are the only rights granted under
this License. No additional rights or licenses will be implied from the
distribution or licensing of Covered Software under this License.
Notwithstanding Section 2.1(b) above, no patent license is granted by a
Contributor:

(a) for any code that a Contributor has removed from Covered Software;
    or

(b) for infringements caused by: (i) Your and any other third party's
    modifications of Covered Software, or (ii) the combination of its
    Contributions with other software (except as part of its Contributor
    Version); or

(c) under Patent Claims infringed by Covered Software in the absence of
    its Contributions.

This License does not grant any rights in the trademarks, service marks,
or logos of any Contributor (except as may be necessary to comply with
the notice requirements in Section 3.4).

2.4. Subsequent Licenses

No Contributor makes additional grants as a result of Your choice to
distribute the Covered Software under a subsequent version of this
License (see Section 10.2) or under the terms of a Secondary License (if
permitted under the terms of Section 3.3).

2.5. Representation

Each Contributor represents that the Contributor believes its
Contributions are its original creation(s) or it has sufficient rights
to grant the rights to its Contributions conveyed by this License.

2.6. Fair Use

This License is not intended to limit any rights You have under
applicable copyright doctrines of fair use, fair dealing, or other
equivalents.

2.7. Conditions

Sections 3.1, 3.2, 3.3, and 3.4 are conditions of the licenses granted
in Section 2.1.

3. Responsibilities
-------------------

3.1. Distribution of Source Form

All distribution of Covered Software in Source Code Form, including any
Modifications that You create or to which You contribute, must be under
the terms of this License. You must inform recipients that the Source
Code Form of the Covered Software is governed by the terms of this
License, and how they can obtain a copy of this License. You may not
attempt to alter or restrict the recipients' rights in the Source Code
Form.

3.2. Distribution of Executable Form

If You distribute Covered Software in Executable Form then:

(a) such Covered Software must also be made available in Source Code
    Form, as described in Section 3.1, and You must inform recipients of
    the Executable Form how they can obtain a copy of such Source Code
    Form by reasonable means in a timely manner, at a charge no more
    than the cost of distribution to the recipient; and

(b) You may distribute such Executable Form under the terms of this
    License, or sublicense it under different terms, provided that the
    license for the Executable Form does not attempt to limit or alter
    the recipients' rights in the Source Code Form under this License.

3.3. Distribution of a Larger Work

You may create and distribute a Larger Work under terms of Your choice,
provided that You also comply with the requirements of this License for
the Covered Software. If the Larger Work is a combination of Covered
Software with a work governed by one or more Secondary Licenses, and the
Covered Software is not Incompatible With Secondary Licenses, this
License permits You to additionally distribute such Covered Software
under the terms of such Secondary License(s), so that the recipient of
the Larger Work may, at their option, further distribute the Covered
Software under the terms of either this License or such Secondary
License(s).

3.4. Notices

You may not remove or alter the substance of any license notices
(including copyright notices, patent notices, disclaimers of warranty,
or limitations of liability) contained within the Source Code Form of
the Covered Software, except that You may alter any license notices to
the extent required to remedy known factual inaccuracies.

3.5. Application of Additional Terms

You may choose to offer, and to charge a fee for, warranty, support,
indemnity or liability obligations to one or more recipients of Covered
Software. However, You may do so only on Your own behalf, and not on
behalf of any Contributor. You must make it absolutely clear that any
such warranty, support, indemnity, or liability obligation is offered by
You alone, and You hereby agree to indemnify every Contributor for any
liability incurred by such Contributor as a result of warranty, support,
indemnity or liability terms You offer. You may include additional
disclaimers of warranty and limitations of liability specific to any
jurisdiction.

4. Inability to Comply Due to Statute or Regulation
---------------------------------------------------

If it is impossible for You to comply with any of the terms of this
License with respect to some or all of the Covered Software due to
statute, judicial order, or regulation then You must: (a) comply with
the terms of this License to the maximum extent possible; and (b)
describe the limitations and the code they affect. Such description must
be placed in a text file included with all distributions of the Covered
Software under this License. Except to the extent prohibited by statute
or regulation, such description must be sufficiently detailed for a
recipient of ordinary skill to be able to understand it.

5. Termination
--------------

5.1. The rights granted under this License will terminate automatically
if You fail to comply with any of its terms. However, if You become
compliant, then the rights granted under this License from a particular
Contributor are reinstated (a) provisionally, unless and until such
Contributor explicitly and finally terminates Your grants, and (b) on an
ongoing basis, if such Contributor fails to notify You of the
non-compliance by some reasonable means prior to 60 days after You have
come back into compliance. Moreover, Your grants from a particular
Contributor are reinstated on an ongoing basis if such Contributor
notifies You of the non-compliance by some reasonable means, this is the
first time You have received notice of non-compliance with this License
from such Contributor, and You become compliant prior to 30 days after
Your receipt of the notice.

5.2. If You initiate litigation against any entity by asserting a patent
infringement claim (excluding declaratory judgment actions,
counter-claims, and cross-claims) alleging that a Contributor Version
directly or indirectly infringes any patent, then the rights granted to
You by any and all Contributors for the Covered Software under Section
2.1 of this License shall terminate.

5.3. In the event of termination under Sections 5.1 or 5.2 above, all
end user license agreements (excluding distributors and resellers) which
have been validly granted by You or Your distributors under this License
prior to termination shall survive termination.

************************************************************************
*                                                                      *
*  6. Disclaimer of Warranty                                           *
*  -------------------------                                           *
*                                                                      *
*  Covered Software is provided under this License on an "as is"       *
*  basis, without warranty of any kind, either expressed, implied, or  *
*  statutory, including, without limitation, warranties that the       *
*  Covered Software is free of defects, merchantable, fit for a        *
*  particular purpose or non-infringing. The entire risk as to the     *
*  quality and performance of the Covered Software is with You.        *
*  Should any Covered Software prove defective in any respect, You     *
*  (not any Contributor) assume the cost of any necessary servicing,   *
*  repair, or correction. This disclaimer of warranty constitutes an   *
*  essential part of this License. No use of any Covered Software is   *
*  authorized under this License except under this disclaimer.         *
*                                                                      *
************************************************************************

************************************************************************
*                                                                      *
*  7. Limitation of Liability                                          *
*  --------------------------                                          *
*                                                                      *
*  Under no circumstances and under no legal theory, whether tort      *
*  (including negligence), contract, or otherwise, shall any           *
*  Contributor, or anyone who distributes Covered Software as          *
*  permitted above, be liable to You for any direct, indirect,         *
*  special, incidental, or consequential damages of any character      *
*  including, without limitation, damages for lost profits, loss of    *
*  goodwill, work stoppage, computer failure or malfunction, or any    *
*  and all other commercial damages or losses, even if such party      *
*  shall have been informed of the possibility of such damages. This   *
*  limitation of liability shall not apply to liability for death or   *
*  personal injury resulting from such party's negligence to the       *
*  extent applicable law prohibits such limitation. Some               *
*  jurisdictions do not allow the exclusion or limitation of           *
*  incidental or consequential damages, so this exclusion and          *
*  limitation may not apply to You.                                    *
*                                                                      *
************************************************************************

8. Litigation
-------------

Any litigation relating to this License may be brought only in the
courts of a jurisdiction where the defendant maintains its principal
place of business and such litigation shall be governed by laws of that
jurisdiction, without reference to its conflict-of-law provisions.
Nothing in this Section shall prevent a party's ability to bring
cross-claims or counter-claims.

9. Miscellaneous
----------------

This License represents the complete agreement concerning the subject
matter hereof. If any provision of this License is held to be
unenforceable, such provision shall be reformed only to the extent
necessary to make it enforceable. Any law or regulation which provides
that the language of a contract shall be construed against the drafter
shall not be used to construe this License against a Contributor.

10. Versions of the License
---------------------------

10.1. New Versions

Mozilla Foundation is the license steward. Except as provided in Section
10.3, no one other than the license steward has the right to modify or
publish new versions of this License. Each version will be given a
distinguishing version number.

10.2. Effect of New Versions

You may distribute the Covered Software under the terms of the version
of the License under which You originally received the Covered Software,
or under the terms of any subsequent version published by the license
steward.

10.3. Modified Versions

If you create software not governed by this License, and you want to
create a new license for such software, you may create and use a
modified version of this License if you rename the license and remove
any references to the name of the license steward (except to note that
such modified license differs from this License).

10.4. Distributing Source Code Form that is Incompatible With Secondary
Licenses

If You choose to distribute Source Code Form that is Incompatible With
Secondary Licenses under the terms of this version of the License, the
notice described in Exhibit B of this License must be attached.

Exhibit A - Source Code Form License Notice
-------------------------------------------

  This Source Code Form is subject to the terms of the Mozilla Public
  License, v. 2.0. If a copy of the MPL was not distributed with this
  file, You can obtain one at http://mozilla.org/MPL/2.0/.

If it is not possible or desirable to put the notice in a particular
file, then You may include the notice in a location (such as a LICENSE
file in a relevant directory) where a recipient would be likely to look
for such a notice.

You may add additional accurate notices of copyright ownership.

Exhibit B - "Incompatible With Secondary Licenses" Notice
---------------------------------------------------------

  This Source Code Form is "Incompatible With Secondary Licenses", as
  defined by the Mozilla Public License, v. 2.0.

@ethereumjs/evm 10.1.3
Mozilla Public License Version 2.0
==================================

1. Definitions
--------------

1.1. "Contributor"
    means each individual or legal entity that creates, contributes to
    the creation of, or owns Covered Software.

1.2. "Contributor Version"
    means the combination of the Contributions of others (if any) used
    by a Contributor and that particular Contributor's Contribution.

1.3. "Contribution"
    means Covered Software of a particular Contributor.

1.4. "Covered Software"
    means Source Code Form to which the initial Contributor has attached
    the notice in Exhibit A, the Executable Form of such Source Code
    Form, and Modifications of such Source Code Form, in each case
    including portions thereof.

1.5. "Incompatible With Secondary Licenses"
    means

    (a) that the initial Contributor has attached the notice described
        in Exhibit B to the Covered Software; or

    (b) that the Covered Software was made available under the terms of
        version 1.1 or earlier of the License, but not also under the
        terms of a Secondary License.

1.6. "Executable Form"
    means any form of the work other than Source Code Form.

1.7. "Larger Work"
    means a work that combines Covered Software with other material, in 
    a separate file or files, that is not Covered Software.

1.8. "License"
    means this document.

1.9. "Licensable"
    means having the right to grant, to the maximum extent possible,
    whether at the time of the initial grant or subsequently, any and
    all of the rights conveyed by this License.

1.10. "Modifications"
    means any of the following:

    (a) any file in Source Code Form that results from an addition to,
        deletion from, or modification of the contents of Covered
        Software; or

    (b) any new file in Source Code Form that contains any Covered
        Software.

1.11. "Patent Claims" of a Contributor
    means any patent claim(s), including without limitation, method,
    process, and apparatus claims, in any patent Licensable by such
    Contributor that would be infringed, but for the grant of the
    License, by the making, using, selling, offering for sale, having
    made, import, or transfer of either its Contributions or its
    Contributor Version.

1.12. "Secondary License"
    means either the GNU General Public License, Version 2.0, the GNU
    Lesser General Public License, Version 2.1, the GNU Affero General
    Public License, Version 3.0, or any later versions of those
    licenses.

1.13. "Source Code Form"
    means the form of the work preferred for making modifications.

1.14. "You" (or "Your")
    means an individual or a legal entity exercising rights under this
    License. For legal entities, "You" includes any entity that
    controls, is controlled by, or is under common control with You. For
    purposes of this definition, "control" means (a) the power, direct
    or indirect, to cause the direction or management of such entity,
    whether by contract or otherwise, or (b) ownership of more than
    fifty percent (50%) of the outstanding shares or beneficial
    ownership of such entity.

2. License Grants and Conditions
--------------------------------

2.1. Grants

Each Contributor hereby grants You a world-wide, royalty-free,
non-exclusive license:

(a) under intellectual property rights (other than patent or trademark)
    Licensable by such Contributor to use, reproduce, make available,
    modify, display, perform, distribute, and otherwise exploit its
    Contributions, either on an unmodified basis, with Modifications, or
    as part of a Larger Work; and

(b) under Patent Claims of such Contributor to make, use, sell, offer
    for sale, have made, import, and otherwise transfer either its
    Contributions or its Contributor Version.

2.2. Effective Date

The licenses granted in Section 2.1 with respect to any Contribution
become effective for each Contribution on the date the Contributor first
distributes such Contribution.

2.3. Limitations on Grant Scope

The licenses granted in this Section 2 are the only rights granted under
this License. No additional rights or licenses will be implied from the
distribution or licensing of Covered Software under this License.
Notwithstanding Section 2.1(b) above, no patent license is granted by a
Contributor:

(a) for any code that a Contributor has removed from Covered Software;
    or

(b) for infringements caused by: (i) Your and any other third party's
    modifications of Covered Software, or (ii) the combination of its
    Contributions with other software (except as part of its Contributor
    Version); or

(c) under Patent Claims infringed by Covered Software in the absence of
    its Contributions.

This License does not grant any rights in the trademarks, service marks,
or logos of any Contributor (except as may be necessary to comply with
the notice requirements in Section 3.4).

2.4. Subsequent Licenses

No Contributor makes additional grants as a result of Your choice to
distribute the Covered Software under a subsequent version of this
License (see Section 10.2) or under the terms of a Secondary License (if
permitted under the terms of Section 3.3).

2.5. Representation

Each Contributor represents that the Contributor believes its
Contributions are its original creation(s) or it has sufficient rights
to grant the rights to its Contributions conveyed by this License.

2.6. Fair Use

This License is not intended to limit any rights You have under
applicable copyright doctrines of fair use, fair dealing, or other
equivalents.

2.7. Conditions

Sections 3.1, 3.2, 3.3, and 3.4 are conditions of the licenses granted
in Section 2.1.

3. Responsibilities
-------------------

3.1. Distribution of Source Form

All distribution of Covered Software in Source Code Form, including any
Modifications that You create or to which You contribute, must be under
the terms of this License. You must inform recipients that the Source
Code Form of the Covered Software is governed by the terms of this
License, and how they can obtain a copy of this License. You may not
attempt to alter or restrict the recipients' rights in the Source Code
Form.

3.2. Distribution of Executable Form

If You distribute Covered Software in Executable Form then:

(a) such Covered Software must also be made available in Source Code
    Form, as described in Section 3.1, and You must inform recipients of
    the Executable Form how they can obtain a copy of such Source Code
    Form by reasonable means in a timely manner, at a charge no more
    than the cost of distribution to the recipient; and

(b) You may distribute such Executable Form under the terms of this
    License, or sublicense it under different terms, provided that the
    license for the Executable Form does not attempt to limit or alter
    the recipients' rights in the Source Code Form under this License.

3.3. Distribution of a Larger Work

You may create and distribute a Larger Work under terms of Your choice,
provided that You also comply with the requirements of this License for
the Covered Software. If the Larger Work is a combination of Covered
Software with a work governed by one or more Secondary Licenses, and the
Covered Software is not Incompatible With Secondary Licenses, this
License permits You to additionally distribute such Covered Software
under the terms of such Secondary License(s), so that the recipient of
the Larger Work may, at their option, further distribute the Covered
Software under the terms of either this License or such Secondary
License(s).

3.4. Notices

You may not remove or alter the substance of any license notices
(including copyright notices, patent notices, disclaimers of warranty,
or limitations of liability) contained within the Source Code Form of
the Covered Software, except that You may alter any license notices to
the extent required to remedy known factual inaccuracies.

3.5. Application of Additional Terms

You may choose to offer, and to charge a fee for, warranty, support,
indemnity or liability obligations to one or more recipients of Covered
Software. However, You may do so only on Your own behalf, and not on
behalf of any Contributor. You must make it absolutely clear that any
such warranty, support, indemnity, or liability obligation is offered by
You alone, and You hereby agree to indemnify every Contributor for any
liability incurred by such Contributor as a result of warranty, support,
indemnity or liability terms You offer. You may include additional
disclaimers of warranty and limitations of liability specific to any
jurisdiction.

4. Inability to Comply Due to Statute or Regulation
---------------------------------------------------

If it is impossible for You to comply with any of the terms of this
License with respect to some or all of the Covered Software due to
statute, judicial order, or regulation then You must: (a) comply with
the terms of this License to the maximum extent possible; and (b)
describe the limitations and the code they affect. Such description must
be placed in a text file included with all distributions of the Covered
Software under this License. Except to the extent prohibited by statute
or regulation, such description must be sufficiently detailed for a
recipient of ordinary skill to be able to understand it.

5. Termination
--------------

5.1. The rights granted under this License will terminate automatically
if You fail to comply with any of its terms. However, if You become
compliant, then the rights granted under this License from a particular
Contributor are reinstated (a) provisionally, unless and until such
Contributor explicitly and finally terminates Your grants, and (b) on an
ongoing basis, if such Contributor fails to notify You of the
non-compliance by some reasonable means prior to 60 days after You have
come back into compliance. Moreover, Your grants from a particular
Contributor are reinstated on an ongoing basis if such Contributor
notifies You of the non-compliance by some reasonable means, this is the
first time You have received notice of non-compliance with this License
from such Contributor, and You become compliant prior to 30 days after
Your receipt of the notice.

5.2. If You initiate litigation against any entity by asserting a patent
infringement claim (excluding declaratory judgment actions,
counter-claims, and cross-claims) alleging that a Contributor Version
directly or indirectly infringes any patent, then the rights granted to
You by any and all Contributors for the Covered Software under Section
2.1 of this License shall terminate.

5.3. In the event of termination under Sections 5.1 or 5.2 above, all
end user license agreements (excluding distributors and resellers) which
have been validly granted by You or Your distributors under this License
prior to termination shall survive termination.

************************************************************************
*                                                                      *
*  6. Disclaimer of Warranty                                           *
*  -------------------------                                           *
*                                                                      *
*  Covered Software is provided under this License on an "as is"       *
*  basis, without warranty of any kind, either expressed, implied, or  *
*  statutory, including, without limitation, warranties that the       *
*  Covered Software is free of defects, merchantable, fit for a        *
*  particular purpose or non-infringing. The entire risk as to the     *
*  quality and performance of the Covered Software is with You.        *
*  Should any Covered Software prove defective in any respect, You     *
*  (not any Contributor) assume the cost of any necessary servicing,   *
*  repair, or correction. This disclaimer of warranty constitutes an   *
*  essential part of this License. No use of any Covered Software is   *
*  authorized under this License except under this disclaimer.         *
*                                                                      *
************************************************************************

************************************************************************
*                                                                      *
*  7. Limitation of Liability                                          *
*  --------------------------                                          *
*                                                                      *
*  Under no circumstances and under no legal theory, whether tort      *
*  (including negligence), contract, or otherwise, shall any           *
*  Contributor, or anyone who distributes Covered Software as          *
*  permitted above, be liable to You for any direct, indirect,         *
*  special, incidental, or consequential damages of any character      *
*  including, without limitation, damages for lost profits, loss of    *
*  goodwill, work stoppage, computer failure or malfunction, or any    *
*  and all other commercial damages or losses, even if such party      *
*  shall have been informed of the possibility of such damages. This   *
*  limitation of liability shall not apply to liability for death or   *
*  personal injury resulting from such party's negligence to the       *
*  extent applicable law prohibits such limitation. Some               *
*  jurisdictions do not allow the exclusion or limitation of           *
*  incidental or consequential damages, so this exclusion and          *
*  limitation may not apply to You.                                    *
*                                                                      *
************************************************************************

8. Litigation
-------------

Any litigation relating to this License may be brought only in the
courts of a jurisdiction where the defendant maintains its principal
place of business and such litigation shall be governed by laws of that
jurisdiction, without reference to its conflict-of-law provisions.
Nothing in this Section shall prevent a party's ability to bring
cross-claims or counter-claims.

9. Miscellaneous
----------------

This License represents the complete agreement concerning the subject
matter hereof. If any provision of this License is held to be
unenforceable, such provision shall be reformed only to the extent
necessary to make it enforceable. Any law or regulation which provides
that the language of a contract shall be construed against the drafter
shall not be used to construe this License against a Contributor.

10. Versions of the License
---------------------------

10.1. New Versions

Mozilla Foundation is the license steward. Except as provided in Section
10.3, no one other than the license steward has the right to modify or
publish new versions of this License. Each version will be given a
distinguishing version number.

10.2. Effect of New Versions

You may distribute the Covered Software under the terms of the version
of the License under which You originally received the Covered Software,
or under the terms of any subsequent version published by the license
steward.

10.3. Modified Versions

If you create software not governed by this License, and you want to
create a new license for such software, you may create and use a
modified version of this License if you rename the license and remove
any references to the name of the license steward (except to note that
such modified license differs from this License).

10.4. Distributing Source Code Form that is Incompatible With Secondary
Licenses

If You choose to distribute Source Code Form that is Incompatible With
Secondary Licenses under the terms of this version of the License, the
notice described in Exhibit B of this License must be attached.

Exhibit A - Source Code Form License Notice
-------------------------------------------

  This Source Code Form is subject to the terms of the Mozilla Public
  License, v. 2.0. If a copy of the MPL was not distributed with this
  file, You can obtain one at http://mozilla.org/MPL/2.0/.

If it is not possible or desirable to put the notice in a particular
file, then You may include the notice in a location (such as a LICENSE
file in a relevant directory) where a recipient would be likely to look
for such a notice.

You may add additional accurate notices of copyright ownership.

Exhibit B - "Incompatible With Secondary Licenses" Notice
---------------------------------------------------------

  This Source Code Form is "Incompatible With Secondary Licenses", as
  defined by the Mozilla Public License, v. 2.0.

@js-sdsl/ordered-map 4.4.2
MIT License

Copyright (c) 2021 Zilong Yao

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

@ethereumjs/statemanager 10.1.3
Mozilla Public License Version 2.0
==================================

1. Definitions
--------------

1.1. "Contributor"
    means each individual or legal entity that creates, contributes to
    the creation of, or owns Covered Software.

1.2. "Contributor Version"
    means the combination of the Contributions of others (if any) used
    by a Contributor and that particular Contributor's Contribution.

1.3. "Contribution"
    means Covered Software of a particular Contributor.

1.4. "Covered Software"
    means Source Code Form to which the initial Contributor has attached
    the notice in Exhibit A, the Executable Form of such Source Code
    Form, and Modifications of such Source Code Form, in each case
    including portions thereof.

1.5. "Incompatible With Secondary Licenses"
    means

    (a) that the initial Contributor has attached the notice described
        in Exhibit B to the Covered Software; or

    (b) that the Covered Software was made available under the terms of
        version 1.1 or earlier of the License, but not also under the
        terms of a Secondary License.

1.6. "Executable Form"
    means any form of the work other than Source Code Form.

1.7. "Larger Work"
    means a work that combines Covered Software with other material, in 
    a separate file or files, that is not Covered Software.

1.8. "License"
    means this document.

1.9. "Licensable"
    means having the right to grant, to the maximum extent possible,
    whether at the time of the initial grant or subsequently, any and
    all of the rights conveyed by this License.

1.10. "Modifications"
    means any of the following:

    (a) any file in Source Code Form that results from an addition to,
        deletion from, or modification of the contents of Covered
        Software; or

    (b) any new file in Source Code Form that contains any Covered
        Software.

1.11. "Patent Claims" of a Contributor
    means any patent claim(s), including without limitation, method,
    process, and apparatus claims, in any patent Licensable by such
    Contributor that would be infringed, but for the grant of the
    License, by the making, using, selling, offering for sale, having
    made, import, or transfer of either its Contributions or its
    Contributor Version.

1.12. "Secondary License"
    means either the GNU General Public License, Version 2.0, the GNU
    Lesser General Public License, Version 2.1, the GNU Affero General
    Public License, Version 3.0, or any later versions of those
    licenses.

1.13. "Source Code Form"
    means the form of the work preferred for making modifications.

1.14. "You" (or "Your")
    means an individual or a legal entity exercising rights under this
    License. For legal entities, "You" includes any entity that
    controls, is controlled by, or is under common control with You. For
    purposes of this definition, "control" means (a) the power, direct
    or indirect, to cause the direction or management of such entity,
    whether by contract or otherwise, or (b) ownership of more than
    fifty percent (50%) of the outstanding shares or beneficial
    ownership of such entity.

2. License Grants and Conditions
--------------------------------

2.1. Grants

Each Contributor hereby grants You a world-wide, royalty-free,
non-exclusive license:

(a) under intellectual property rights (other than patent or trademark)
    Licensable by such Contributor to use, reproduce, make available,
    modify, display, perform, distribute, and otherwise exploit its
    Contributions, either on an unmodified basis, with Modifications, or
    as part of a Larger Work; and

(b) under Patent Claims of such Contributor to make, use, sell, offer
    for sale, have made, import, and otherwise transfer either its
    Contributions or its Contributor Version.

2.2. Effective Date

The licenses granted in Section 2.1 with respect to any Contribution
become effective for each Contribution on the date the Contributor first
distributes such Contribution.

2.3. Limitations on Grant Scope

The licenses granted in this Section 2 are the only rights granted under
this License. No additional rights or licenses will be implied from the
distribution or licensing of Covered Software under this License.
Notwithstanding Section 2.1(b) above, no patent license is granted by a
Contributor:

(a) for any code that a Contributor has removed from Covered Software;
    or

(b) for infringements caused by: (i) Your and any other third party's
    modifications of Covered Software, or (ii) the combination of its
    Contributions with other software (except as part of its Contributor
    Version); or

(c) under Patent Claims infringed by Covered Software in the absence of
    its Contributions.

This License does not grant any rights in the trademarks, service marks,
or logos of any Contributor (except as may be necessary to comply with
the notice requirements in Section 3.4).

2.4. Subsequent Licenses

No Contributor makes additional grants as a result of Your choice to
distribute the Covered Software under a subsequent version of this
License (see Section 10.2) or under the terms of a Secondary License (if
permitted under the terms of Section 3.3).

2.5. Representation

Each Contributor represents that the Contributor believes its
Contributions are its original creation(s) or it has sufficient rights
to grant the rights to its Contributions conveyed by this License.

2.6. Fair Use

This License is not intended to limit any rights You have under
applicable copyright doctrines of fair use, fair dealing, or other
equivalents.

2.7. Conditions

Sections 3.1, 3.2, 3.3, and 3.4 are conditions of the licenses granted
in Section 2.1.

3. Responsibilities
-------------------

3.1. Distribution of Source Form

All distribution of Covered Software in Source Code Form, including any
Modifications that You create or to which You contribute, must be under
the terms of this License. You must inform recipients that the Source
Code Form of the Covered Software is governed by the terms of this
License, and how they can obtain a copy of this License. You may not
attempt to alter or restrict the recipients' rights in the Source Code
Form.

3.2. Distribution of Executable Form

If You distribute Covered Software in Executable Form then:

(a) such Covered Software must also be made available in Source Code
    Form, as described in Section 3.1, and You must inform recipients of
    the Executable Form how they can obtain a copy of such Source Code
    Form by reasonable means in a timely manner, at a charge no more
    than the cost of distribution to the recipient; and

(b) You may distribute such Executable Form under the terms of this
    License, or sublicense it under different terms, provided that the
    license for the Executable Form does not attempt to limit or alter
    the recipients' rights in the Source Code Form under this License.

3.3. Distribution of a Larger Work

You may create and distribute a Larger Work under terms of Your choice,
provided that You also comply with the requirements of this License for
the Covered Software. If the Larger Work is a combination of Covered
Software with a work governed by one or more Secondary Licenses, and the
Covered Software is not Incompatible With Secondary Licenses, this
License permits You to additionally distribute such Covered Software
under the terms of such Secondary License(s), so that the recipient of
the Larger Work may, at their option, further distribute the Covered
Software under the terms of either this License or such Secondary
License(s).

3.4. Notices

You may not remove or alter the substance of any license notices
(including copyright notices, patent notices, disclaimers of warranty,
or limitations of liability) contained within the Source Code Form of
the Covered Software, except that You may alter any license notices to
the extent required to remedy known factual inaccuracies.

3.5. Application of Additional Terms

You may choose to offer, and to charge a fee for, warranty, support,
indemnity or liability obligations to one or more recipients of Covered
Software. However, You may do so only on Your own behalf, and not on
behalf of any Contributor. You must make it absolutely clear that any
such warranty, support, indemnity, or liability obligation is offered by
You alone, and You hereby agree to indemnify every Contributor for any
liability incurred by such Contributor as a result of warranty, support,
indemnity or liability terms You offer. You may include additional
disclaimers of warranty and limitations of liability specific to any
jurisdiction.

4. Inability to Comply Due to Statute or Regulation
---------------------------------------------------

If it is impossible for You to comply with any of the terms of this
License with respect to some or all of the Covered Software due to
statute, judicial order, or regulation then You must: (a) comply with
the terms of this License to the maximum extent possible; and (b)
describe the limitations and the code they affect. Such description must
be placed in a text file included with all distributions of the Covered
Software under this License. Except to the extent prohibited by statute
or regulation, such description must be sufficiently detailed for a
recipient of ordinary skill to be able to understand it.

5. Termination
--------------

5.1. The rights granted under this License will terminate automatically
if You fail to comply with any of its terms. However, if You become
compliant, then the rights granted under this License from a particular
Contributor are reinstated (a) provisionally, unless and until such
Contributor explicitly and finally terminates Your grants, and (b) on an
ongoing basis, if such Contributor fails to notify You of the
non-compliance by some reasonable means prior to 60 days after You have
come back into compliance. Moreover, Your grants from a particular
Contributor are reinstated on an ongoing basis if such Contributor
notifies You of the non-compliance by some reasonable means, this is the
first time You have received notice of non-compliance with this License
from such Contributor, and You become compliant prior to 30 days after
Your receipt of the notice.

5.2. If You initiate litigation against any entity by asserting a patent
infringement claim (excluding declaratory judgment actions,
counter-claims, and cross-claims) alleging that a Contributor Version
directly or indirectly infringes any patent, then the rights granted to
You by any and all Contributors for the Covered Software under Section
2.1 of this License shall terminate.

5.3. In the event of termination under Sections 5.1 or 5.2 above, all
end user license agreements (excluding distributors and resellers) which
have been validly granted by You or Your distributors under this License
prior to termination shall survive termination.

************************************************************************
*                                                                      *
*  6. Disclaimer of Warranty                                           *
*  -------------------------                                           *
*                                                                      *
*  Covered Software is provided under this License on an "as is"       *
*  basis, without warranty of any kind, either expressed, implied, or  *
*  statutory, including, without limitation, warranties that the       *
*  Covered Software is free of defects, merchantable, fit for a        *
*  particular purpose or non-infringing. The entire risk as to the     *
*  quality and performance of the Covered Software is with You.        *
*  Should any Covered Software prove defective in any respect, You     *
*  (not any Contributor) assume the cost of any necessary servicing,   *
*  repair, or correction. This disclaimer of warranty constitutes an   *
*  essential part of this License. No use of any Covered Software is   *
*  authorized under this License except under this disclaimer.         *
*                                                                      *
************************************************************************

************************************************************************
*                                                                      *
*  7. Limitation of Liability                                          *
*  --------------------------                                          *
*                                                                      *
*  Under no circumstances and under no legal theory, whether tort      *
*  (including negligence), contract, or otherwise, shall any           *
*  Contributor, or anyone who distributes Covered Software as          *
*  permitted above, be liable to You for any direct, indirect,         *
*  special, incidental, or consequential damages of any character      *
*  including, without limitation, damages for lost profits, loss of    *
*  goodwill, work stoppage, computer failure or malfunction, or any    *
*  and all other commercial damages or losses, even if such party      *
*  shall have been informed of the possibility of such damages. This   *
*  limitation of liability shall not apply to liability for death or   *
*  personal injury resulting from such party's negligence to the       *
*  extent applicable law prohibits such limitation. Some               *
*  jurisdictions do not allow the exclusion or limitation of           *
*  incidental or consequential damages, so this exclusion and          *
*  limitation may not apply to You.                                    *
*                                                                      *
************************************************************************

8. Litigation
-------------

Any litigation relating to this License may be brought only in the
courts of a jurisdiction where the defendant maintains its principal
place of business and such litigation shall be governed by laws of that
jurisdiction, without reference to its conflict-of-law provisions.
Nothing in this Section shall prevent a party's ability to bring
cross-claims or counter-claims.

9. Miscellaneous
----------------

This License represents the complete agreement concerning the subject
matter hereof. If any provision of this License is held to be
unenforceable, such provision shall be reformed only to the extent
necessary to make it enforceable. Any law or regulation which provides
that the language of a contract shall be construed against the drafter
shall not be used to construe this License against a Contributor.

10. Versions of the License
---------------------------

10.1. New Versions

Mozilla Foundation is the license steward. Except as provided in Section
10.3, no one other than the license steward has the right to modify or
publish new versions of this License. Each version will be given a
distinguishing version number.

10.2. Effect of New Versions

You may distribute the Covered Software under the terms of the version
of the License under which You originally received the Covered Software,
or under the terms of any subsequent version published by the license
steward.

10.3. Modified Versions

If you create software not governed by this License, and you want to
create a new license for such software, you may create and use a
modified version of this License if you rename the license and remove
any references to the name of the license steward (except to note that
such modified license differs from this License).

10.4. Distributing Source Code Form that is Incompatible With Secondary
Licenses

If You choose to distribute Source Code Form that is Incompatible With
Secondary Licenses under the terms of this version of the License, the
notice described in Exhibit B of this License must be attached.

Exhibit A - Source Code Form License Notice
-------------------------------------------

  This Source Code Form is subject to the terms of the Mozilla Public
  License, v. 2.0. If a copy of the MPL was not distributed with this
  file, You can obtain one at http://mozilla.org/MPL/2.0/.

If it is not possible or desirable to put the notice in a particular
file, then You may include the notice in a location (such as a LICENSE
file in a relevant directory) where a recipient would be likely to look
for such a notice.

You may add additional accurate notices of copyright ownership.

Exhibit B - "Incompatible With Secondary Licenses" Notice
---------------------------------------------------------

  This Source Code Form is "Incompatible With Secondary Licenses", as
  defined by the Mozilla Public License, v. 2.0.

@ethereumjs/binarytree 10.1.3
The MIT License (MIT)

Copyright (c) 2025 EthereumJS 

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


ethers 6.14.4
MIT License

Copyright (c) 2016-2025 Richard Moore

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

@adraffy/ens-normalize 1.10.1
MIT License

Copyright (c) 2021 Andrew Raffensperger

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

aes-js 4.0.0-beta.5
The MIT License (MIT)

Copyright (c) 2022 Richard Moore

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.


*/

// #endregion
