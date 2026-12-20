// สร้างคลังโจทย์แข่งอันดับโหมดอิสระ: ทุกรูปแบบ × ขนาด × ระดับ (เก็บเฉพาะ hash ของคำตอบ ให้เซิร์ฟเวอร์ใช้ตรวจ)
//   node tools/precompute-free.js index.html functions/_free-pool.js
// ต้องสร้างใหม่เมื่อแก้ generatePuzzle / TYPES ใน index.html (ตรวจด้วย node tools/test-free.mjs)
// โจทย์ที่สร้างไม่สำเร็จหรือใช้เวลาสร้างนานจะถูกข้าม เพราะเวลาแข่งเริ่มนับตั้งแต่เซิร์ฟเวอร์แจกโจทย์
const fs=require('fs'),crypto=require('crypto');
const {Worker,isMainThread,parentPort,workerData}=require('worker_threads');
const PER=100,MAX_MS=250,THREADS=6;
function engine(file){
  const html=fs.readFileSync(file,'utf8');
  const a=html.indexOf('/* ================== ข้อมูลประเภทซูโดกุ'),b=html.indexOf('/* ================== วาดหน้า');
  return new Function(html.slice(a,b)+'\nreturn {generatePuzzle,hashStr,TYPES};')();
}
if(isMainThread){
  const [,,src,dest]=process.argv,E=engine(src),keys=[],out={},t0=Date.now();let skipped=0,live=THREADS;
  for(const [type,T] of Object.entries(E.TYPES))for(const size of T.sizes)for(const diff of ['easy','medium','hard'])
    for(const box of size===9?['h']:['h','v'])keys.push(`${type}-${size}-${diff}-${box}`);
  const queue=keys.slice();
  for(let w=0;w<THREADS;w++){
    const k=new Worker(__filename,{workerData:src});
    const next=()=>k.postMessage(queue.pop()||null);
    k.on('message',m=>{if(m){out[m.key]=[m.idx,m.h];skipped+=m.skipped}next()});
    k.on('error',e=>{throw e});
    k.on('exit',()=>{if(--live)return;
      fs.writeFileSync(dest,'// สร้างโดย tools/precompute-free.js ห้ามแก้ด้วยมือ: {ตาราง: [[เลขโจทย์], hash คำตอบละ 10 ตัวอักษรต่อกัน]}\nexport const FREE_POOL = {\n'+
        keys.map(x=>JSON.stringify(x)+':'+JSON.stringify(out[x])).join(',\n')+'\n};\n');
      console.error(keys.length,'boards, skipped',skipped,'seeds,',Date.now()-t0,'ms');});
  }
}else{
  const E=engine(workerData);
  parentPort.on('message',key=>{
    if(!key){parentPort.close();return}
    const [type,size,diff,box]=key.split('-'),want=+size===9?PER:PER/2,idx=[];let h='',i=0;
    for(;idx.length<want;i++){
      if(i>want*20)throw new Error('too many skipped seeds: '+key);
      const seed=key+'-'+i,t=performance.now();let P;
      try{P=E.generatePuzzle(type,+size,diff,E.hashStr('play|'+seed),box)}catch(e){continue}
      if(performance.now()-t>MAX_MS)continue;
      idx.push(i);h+=crypto.createHash('sha256').update(seed+'|'+Array.from(P.sol).join('')).digest('hex').slice(0,10);
    }
    parentPort.postMessage({key,idx,h,skipped:i-want});
  });
  parentPort.postMessage(null);
}
