import {spawn} from 'node:child_process'
import {check} from './core.mjs'

// Container only. No shell, keys, caller-supplied switches or persistent temp
// files. Native macOS continues to use the existing Vision reader.
function run(program,args,bytes,deadline,max=1024*1024){
  const timeout=Math.max(1,Math.min(deadline-Date.now(),20000))
  return new Promise((resolve,reject)=>{
    const proc=spawn('/usr/bin/'+program,args,{stdio:['pipe','pipe','ignore'],timeout,killSignal:'SIGKILL',
      env:{PATH:'/usr/bin:/bin',HOME:'/tmp',LANG:'C.UTF-8',OMP_THREAD_LIMIT:'2'}})
    const chunks=[]
    let length=0
    proc.on('error',reject)
    proc.stdout.on('data',chunk=>{
      length+=chunk.length
      if(length>max)proc.kill('SIGKILL')
      else chunks.push(chunk)
    })
    proc.on('close',code=>code===0&&length<=max?resolve(Buffer.concat(chunks)):reject(Error('reader')))
    proc.stdin.on('error',()=>{})
    proc.stdin.end(bytes)
  })
}
const textOf=bytes=>bytes.toString('utf8').replaceAll('\f','').trim()
async function imageText(bytes,deadline){
  const text=textOf(await run('tesseract',['stdin','stdout','-l','chi_sim+eng','--psm','6'],bytes,deadline))
  return {source:'本机图片识别',text:text.replace(/([\u3400-\u9fff]) +(?=[\u3400-\u9fff])/g,'$1'),uncertain:true}
}
let workers=0
export async function linuxRead(bytes,ext){
  check(workers<3,'本机识别正在处理其他附件，请稍后再试。',429)
  workers++
  try{
    const deadline=Date.now()+55000
    if(ext!=='.pdf')return [await imageText(bytes,deadline)]
    const info=textOf(await run('pdfinfo',['-'],bytes,deadline))
    const pages=Number(info.match(/^Pages:\s+(\d+)/m)?.[1])
    check(pages>0&&pages<=6,'请上传每份不超过 6 页的有效 PDF。')
    const result=[]
    for(let n=1;n<=pages;n++){
      const selection=['-f',String(n),'-l',String(n)]
      const value=textOf(await run('pdftotext',[...selection,'-layout','-','-'],bytes,deadline))
      if(value.length>=12)result.push({source:'PDF 文本',text:value})
      else{
        const image=await run('pdftoppm',[...selection,'-singlefile','-png','-scale-to','2200','-'],bytes,deadline,20*1024*1024)
        result.push(await imageText(image,deadline))
      }
    }
    return result
  }finally{workers--}
}
