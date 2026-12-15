import {describe,expect,it} from 'vitest'
import {normalize} from './ingest'
import {kyivDate} from './editor'
function fixture(){
 const c={id:'a'.repeat(32),tender_id:'b'.repeat(32),tenderID:'UA-2026-10-01-001001-a',contractID:'UA-2026-10-01-001001-a-a1',status:'active',dateSigned:'2026-10-02T12:00:00+03:00',value:{amount:1171.05,currency:'UAH'},buyer:{name:'Комунальна бібліотека'},items:[{description:'Набір книжок для читального залу',quantity:2,unit:{name:'штука'},classification:{id:'22110000-4'}}]}
 const t={id:c.tender_id,tenderID:c.tenderID,status:'complete',contracts:[{id:c.id,status:c.status,value:c.value}]}
 return {c,t}
}
const now=new Date('2026-12-16T11:11:00Z')
describe('source normalization',()=>{
 it('uses contract amount, exact minor units, and official link',()=>{
  const {c,t}=fixture()
  expect(normalize(c,t,now)).toMatchObject({minor:117105,url:'https://prozorro.gov.ua/tender/'+c.tenderID})
 })
 it('rejects value conflicts, inactive and amended contracts',()=>{
  const {c,t}=fixture()
  expect(normalize({...c,value:{...c.value,amount:700}},t,now)).toBeNull()
  expect(normalize({...c,status:'cancelled'},t,now)).toBeNull()
  expect(normalize({...c,changes:[{}]},t,now)).toBeNull()
 })
 it('does not auto-queue ambiguous groups, sensitive buyers, or missing amounts',()=>{
  const {c,t}=fixture()
  expect(normalize({...c,items:[...c.items,...c.items]},t,now)).toBeNull()
  expect(normalize({...c,buyer:{name:'Підрозділ СБУ'}},t,now)).toBeNull()
  expect(normalize({...c,value:undefined},t,now)).toBeNull()
 })
 it('uses Kyiv date at both winter and summer rollover',()=>{
  expect(kyivDate(new Date('2026-12-15T22:00:00Z'))).toBe('2026-12-16')
  expect(kyivDate(new Date('2026-07-01T20:59:59Z'))).toBe('2026-07-01')
  expect(kyivDate(new Date('2026-07-01T21:00:00Z'))).toBe('2026-07-02')
 })
})
