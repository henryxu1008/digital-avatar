// Display names only. Stable page IDs and persisted permission keys remain unchanged.
export function serviceLabel(value:string):string{
 const labels:Record<string,string>={
  '技能商品':'智能服务','资源商品':'智能服务','技能商品与订单':'智能服务与订单',
  '商品管理':'服务管理','平台商品':'平台服务','师生商品':'师生服务','课程商品':'课程服务',
  '课程专属商品':'课程专属服务','商品对话':'服务对话','商品会话':'服务会话',
  '商品详情':'服务详情','商品收益':'服务收益','商品对话轮次':'服务对话轮次',
  '前往技能商品':'前往智能服务','暂无已发布商品':'暂无已发布服务',
 };
 return labels[value]||value;
}
/** Stable permission keys retain their original names in storage. */
export function adminPageLabel(value:string):string{
 return ({'商品管理':'资源广场管理','知识库治理':'知识库管理','人工受理台':'工单中心','场景路由':'模型分配'} as Record<string,string>)[value]||value;
}
