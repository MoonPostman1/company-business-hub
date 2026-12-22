import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {recognize,Vault} from '../hub/oa/receipts.js'
import {normalizeRows} from '../hub/oa/invoice.js'
const dir=mkdtempSync(join(tmpdir(),'lzx-receipt-'))
const vault=new Vault(':memory:','QAONLY')
try{
  const reader=join(dir,'reader')
  execFileSync('/usr/bin/swiftc',['native/InvoiceReader.swift','-o',reader])
  execFileSync('/usr/bin/swift',['tests/InvoiceSamples.swift',dir])
  for(const name of ['sample.pdf','scan.pdf','sample.png','sample.jpg']){
    const id=await vault.upload(readFileSync(join(dir,name)),name,b=>recognize(b,reader))
    const [p]=vault.list().find(f=>f.id===id).pages
    const image=await recognize(readFileSync(join(dir,name)),reader,0)
    assert.equal(image.subarray(0,3).toString('hex'),'ffd8ff')
    assert.equal(p.excluded,false)
    assert.deepEqual(normalizeRows([p.items]),[{type:'住宿',amount:1180,nights:2,date:'2026-12-08',invoice_no:'12345678901234567890',invoice_title:'LZX科技有限公司'}])
    console.log(name,p.source,'六项通过')
  }
}finally{vault.close();rmSync(dir,{recursive:true,force:true})}
