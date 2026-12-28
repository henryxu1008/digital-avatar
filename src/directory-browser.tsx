import {useEffect,useState} from 'react';
import type {User} from './identity';
import type {DirectoryMode} from './directory-state';
import {selectProjectAccount} from './local-persistence';

const modes:Record<string,DirectoryMode>={
 '实训统计':'reviews','记忆治理':'memory','备份与恢复':'backup','测试数据重置':'reset',
 '积分与账务':'finance','对账管理':'finance','额度与兑换码':'distribution','服务结算':'settlement',
 '运维概览':'audit','服务监控':'audit','任务与事件':'audit','调用与审计':'audit','日志与审计':'audit',
 '人工受理台':'support','申诉管理':'appeals',
};
export function pageDirectoryMode(role:User['role'],page:string):DirectoryMode{
 if(role==='管理端')return modes[page]??'';
 if(page==='个人设置')return 'orgs';
 if(role==='学生端')return '';
 if(page==='班级与学生')return 'roster';
 if(page==='实验安排')return 'experiments';
 return '';
}
export function DirectoryGate({user,mode}:{user:User;mode:DirectoryMode}){
 const [failed,setFailed]=useState(false);
 useEffect(()=>{
  let current=true;
  void selectProjectAccount(user.id,mode).catch(()=>{if(current)setFailed(true)});
  return ()=>{current=false};
 },[user.id,mode]);
 return failed?<p role="alert">目录已更新，请刷新后重新确认。</p>:<p role="status">正在读取目录…</p>;
}
