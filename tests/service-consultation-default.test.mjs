import test from 'node:test';
import assert from 'node:assert/strict';
import {serviceConsultationOpen} from '../src/service-consultation-default.ts';

test('public service inquiries default to open',()=>{
 assert.equal(serviceConsultationOpen({}),true);
 assert.equal(serviceConsultationOpen({consultationEnabled:true}),true);
 assert.equal(serviceConsultationOpen({consultationEnabled:false}),false);
});
test('course-only services do not accept public inquiries',()=>{
 assert.equal(serviceConsultationOpen({policy:{courseId:1}}),false);
 assert.equal(serviceConsultationOpen({policy:{courseId:1},consultationEnabled:true}),false);
});
