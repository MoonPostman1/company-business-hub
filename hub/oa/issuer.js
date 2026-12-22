// This is an external OA issuer, not an application label. Its historical tax
// identity also appears in first-login envelopes issued before the rename.
export const classroomIssuer='云帆'
const issuers=['LZX',classroomIssuer]
export const companyName=issuer=>issuer+'科技有限公司'
export const invoiceTitles=Object.freeze(issuers.map(companyName))
export const policyNumber=(issuer,number)=>issuer+'财〔2025〕'+number+' 号'

// Do not reissue an outside organization's document number in the product's name.
export const reference=number=>number===policyNumber(classroomIssuer,20)?'（2025 年第 20 号）':number

export function ruleIssuer(schema){
  const rule=schema?.rules?.find(r=>r?.code==='R-TRV-05')
  const text=String(rule?.content??'').replace(/\s/g,'')
  const matches=[...text.matchAll(/抬头必须是“([^”]+)”/g)]
  if(matches.length===1)return issuers.find(i=>matches[0][1]===companyName(i))
}

// The document and its source must agree on the same approved issuer.
export function documentIssuer(text,number,sourceNumber){
  const clean=value=>String(value??'').replace(/\s/g,'')
  const body=clean(text)
  const found=issuers.filter(i=>body.includes(clean(policyNumber(i,number))))
  if(found.length===1&&(!sourceNumber||clean(sourceNumber)===clean(policyNumber(found[0],number))))return found[0]
}
