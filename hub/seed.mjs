import {blank,demoUsers,H,W,B,nextDay,day,dayMS,cn} from './core.mjs'
import {chunks} from './knowledge.mjs'
export function demo(now=Date.now()){
  const s=blank(demoUsers),date=day(now),ago=n=>now-n*dayMS,dateOf=n=>nextDay(date,n)
  s.users.find(u=>u.id==='I71').initialComp=660
  s.users.find(u=>u.id==='S71').initialComp=240
  s.customers=[
    ['张伟','海川智造','上海 · 浦东新区金桥路'],['张伟','青禾物流','苏州 · 工业园区星港街'],
    ['赵洁','南山精密','深圳 · 南山区科苑路'],['许言','星海医疗','北京 · 海淀区中关村'],['王珂','云港供应链','宁波 · 北仑区']
  ].map(([name,company,address],i)=>({id:'C00'+(i+1),name,company,entity_type:'公司',address,phone:'1390000000'+i,owner:'S71',notes:['完成现场勘察，确认需求范围。'],at:ago(86-i*5)}))
  const samples=[
    ['海川智造 · 产线升级',3,68,480000,288000,0,14600,26800,1200],
    ['青禾物流 · 分拣中心',5,100,360000,315000,-4,11200,35000,0],
    ['南山精密 · 设备联网',5,100,260000,208000,3,8600,18300,650],
    ['星海医疗 · 机房改造',2,0,190000,57000,0,0,0,0],
    ['云港供应链 · 一期',0,0,0,0,0,0,0,0]]
  for(const [i,[name,stage,progress,amt,paid,due,expense,material,repair]] of samples.entries()){
    const id='P00'+(i+1)
    const p={id,name,customer_id:s.customers[i].id,owner:'S71',manager:'P71',members:stage>=3?['I71','I72']:[],
      at:ago(78-i*11),stage,progress,contract:amt*100,plan:[],days:30}
    if(amt){
      p.plan=[{id:id+'-A',name:'首款',amount:paid*100,received:paid*100,waived:0,due:dateOf(-32+i*4),cleared:dateOf(-34+i*4),tail:false},
        {id:id+'-T',name:'尾款',amount:(amt-paid)*100,received:0,waived:0,due:stage===5?dateOf(due):null,tail:true}]
      if(stage===5)p.accepted=dateOf(due-30)
      if(stage>=3){p.start=dateOf(-40);p.end=dateOf(stage===5?-5:14)}
      for(const [j,[type,val,detail]] of [['回款',paid,'首款到账'],['耗材',material,'布线与现场安装材料'],['报销',expense,'现场实施费用'],['维修',repair,'检测仪校准维修']].entries()){
        if(val)s.events.push({id:'evt'+i+j,project_id:id,type,amount:val*100,detail,at:ago(34-i*4-j*6),by:'H71',ref:p.plan[0].id})
      }
    }
    s.projects.push(p)
  }
  const p=s.projects[4],c=s.customers[4]
  s.requests=[{id:'REQ-0001',kind:'立项',by:'S71',at:ago(.1),status:'审批中',step:0,next:B,chain:[B],history:[],warning:'',
    data:{project_id:p.id,name:p.name,company:c.company,customer_name:c.name,phone:'139****0004',address:c.address,remark:'仓储与配送数据协同。',credit:'暂无履约记录'}},
    {id:'REQ-0002',kind:'加班',by:'I72',at:ago(.3),status:'审批中',step:1,next:B,chain:[H,B],history:[{by:'H71',result:'同意',role:H,at:ago(.1)}],
      data:{date:dateOf(-1),stamp:dateOf(-1)+'T20:00',minutes:150,reason:'分拣线联调与现场复测'}}]
  s.clock.push({id:'clock-1',uid:'I72',kind:'签退',date:dateOf(-1),stamp:dateOf(-1)+'T20:00',status:'正常',project_id:'P001',address:'海川智造'})
  s.assets=[['EQ-1001','网络分析仪','I71','P001'],['EQ-1002','激光测距仪','I72','P002'],['EQ-1003','便携示波器'],['EQ-1004','标签打印机'],['EQ-1005','数字万用表']]
    .map(([sn,name,holder,project_id],i)=>({id:sn,sn,name,holder:holder||null,project_id:project_id||null,status:holder?'外借':'在库',cost:[658000,238000,489000,160000,52000][i]}))
  s.stock=[{id:'MAT-01',name:'六类网线（米）',qty:680,cost:540,reserved:0},{id:'MAT-02',name:'工业连接器（个）',qty:120,cost:3500,reserved:0}]
  s.alloc=[{id:'allocation-001',project_id:'P002',holder:'I72',sku:'MAT-02',pending:0,qty:10}]
  s.progress=[{id:'update-001',project_id:'P001',at:ago(1),by:'I71',percent:68,note:'已完成 3 号线联调，下一步进行负载测试。'}]
  s.policies=[{id:'POL-01',title:'考勤与休假规则（演示）',version:'V1.0',effective:dateOf(-60),owner:'H71',category:'考勤请假',at:ago(60),active:true,
    parts:chunks('第一条 签到与签退\n工作日 08:30 签到，17:30 签退。午休默认为 12:00 至 13:00。\n第二条 补签\n每月最多补签 3 次，审批中的申请占用次数，驳回后释放。由人事财务审批。\n第三条 加班和调休\n加班从 17:30 算到实际签退，须经人事财务和老板审批后转为调休。调休申请会冻结所需时长。\n第四条 年假\n每年有 5 个工作日年假。请假按实际工作时间计算，扣除午休，跳过非工作日。')}]
  return s
}
