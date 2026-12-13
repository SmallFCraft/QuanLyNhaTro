const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {runInNewContext}=require('node:vm');
function api(){const context={document:{readyState:'loading',addEventListener(){},documentElement:{}},MutationObserver:class{observe(){}}};runInNewContext(readFileSync(join(__dirname,'../shared/js/date-format.js'),'utf8'),context);return context.DatePicker;}
test('Presets count calendar days, start the week on Monday and handle leap/year boundaries',()=>{
 const picker=api();assert.ok(picker,'Missing shared picker');
 const now=new Date(2028,2,1,15,45);
 for(const [key,want] of [['today',['2028-03-01','2028-03-01']],['7days',['2028-02-24','2028-03-01']],['week',['2028-02-28','2028-03-01']],['30days',['2028-02-01','2028-03-01']],['month',['2028-03-01','2028-03-01']]])assert.deepEqual(Array.from(picker.preset(key,now)),want);
 assert.deepEqual(Array.from(picker.preset('week',new Date(2027,0,3))),['2026-12-28','2027-01-03']);
});
