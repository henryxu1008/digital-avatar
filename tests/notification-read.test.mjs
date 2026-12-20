import test from 'node:test';
import assert from 'node:assert/strict';
import {seedStore,activeUser,publishNotice} from '../src/identity.ts';
import {saveAnnouncement} from '../src/service-linkage.ts';
import {notificationVersions,markNotificationRead,unreadNotificationCount,platformVersion,teachingVersion} from '../src/notification-read.ts';

test('reads are scoped to the recipient and announcement revision',()=>{
 let s=seedStore();const teacher=activeUser(s,'T001'),student=activeUser(s,'S001'),admin=activeUser(s,'A001');
 s=publishNotice(s,teacher,'C01','课堂标题','课堂内容');
 s=saveAnnouncement(s,admin,{title:'平台公告',content:'内容',audience:'全部',status:'已发布'});
 const notice=s.notices[0],announcement=s.platformAnnouncements[0];
 assert.equal(notice.authorId,teacher.id);
 const items=notificationVersions(s,student);
 assert.equal(unreadNotificationCount(items),2);
 s=markNotificationRead(s,student.id,platformVersion(announcement));
 assert.equal(unreadNotificationCount(items,s.notificationReads[student.id]),1);
 assert.equal(unreadNotificationCount(notificationVersions(s,teacher),s.notificationReads[teacher.id]),2);
 s=markNotificationRead(s,student.id,teachingVersion(notice.id));
 assert.equal(unreadNotificationCount(items,s.notificationReads[student.id]),0);
 assert.equal(markNotificationRead(s,student.id,{key:'platform:unknown',version:'1'}),s);
 const revised={...s,platformAnnouncements:[{...announcement,updatedAt:announcement.updatedAt+'-new'}]};
 assert.equal(unreadNotificationCount(notificationVersions(revised,student),s.notificationReads[student.id]),1);
});
