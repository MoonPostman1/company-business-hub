export const schema={
  form_code:'TRAVEL_EXPENSE',
  fields:[{key:'trip_no',required:true,type:'text'},{key:'items',required:true,type:'items'}],
  item_fields:['type','date','amount','invoice_no','invoice_title','nights'].map((key,i)=>({
    key,required:key!=='nights',type:['enum','date','money','text','text','int'][i],
    ...(i===0?{options:['城市间交通','住宿','市内交通']}:{}),
  })),
  rules:['必填','不得超过50000','本人已通过','超标说明单价','每日不超过150元','结束后30日内','抬头必须是“LZX科技有限公司”','一张审批中或已通过'].map((content,i)=>({
    content,code:i<2?'R-GEN-0'+(i+1):'R-TRV-0'+(i-1)
  }))
}
