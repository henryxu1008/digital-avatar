import test from 'node:test';
import assert from 'node:assert/strict';
import {announcementMediaKind,validAnnouncementMedia,announcementMediaLimit} from '../src/announcement-media.ts';
test('announcement media accepts only supported, bounded files',()=>{
 const m={id:'12345678-1234-1234-1234-123456789abc',name:'guide.png',kind:'image',size:100};
 assert.equal(announcementMediaKind('clip.MP4'),'video');
 assert.equal(announcementMediaKind('voice.mp3'),'audio');
 assert.equal(announcementMediaKind('file.html'),undefined);
 assert.equal(validAnnouncementMedia([m]),true);
 assert.equal(validAnnouncementMedia([m,m]),false);
 assert.equal(validAnnouncementMedia([{...m,size:announcementMediaLimit+1}]),false);
 assert.equal(validAnnouncementMedia([{...m,kind:'video'}]),false);
});
