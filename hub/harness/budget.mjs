// Shared by the root and all descendants. Never accept limits from a browser
// or tool arguments. Token fallback is a conservative approximation, not billing.
function limit(name,defaultValue,ceiling){
  const n=Number(process.env['LZX_'+name]??process.env['YUNFAN_'+name])
  return Number.isSafeInteger(n)&&n>0?Math.min(n,ceiling):defaultValue
}
export function turnBudget(cancel){
  const timeout=AbortSignal.timeout(limit('TURN_SECONDS',90,300)*1000)
  const signal=cancel?AbortSignal.any([cancel,timeout]):timeout
  let calls=limit('MODEL_CALLS',18,50),tools=limit('TOOL_CALLS',36,100)
  let tokens=limit('TOKEN_BUDGET',180000,500000)
  return {
    signal,
    model(){
      if(signal.aborted||tokens<=0||calls<=0)return false
      calls--
      return true
    },
    charge(used,request,message){
      tokens-=Number.isSafeInteger(used)&&used>0?used:Math.ceil(Buffer.byteLength(JSON.stringify([request,message]))/2)
    },
    allocate(count){
      const available=Math.min(count,tools)
      tools-=available
      return available
    },
    get last(){return calls<=1||tools<=0||tokens<=0}
  }
}
