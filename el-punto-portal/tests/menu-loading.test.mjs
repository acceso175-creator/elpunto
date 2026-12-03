import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadInitialMenu } from '../src/lib/menuLoading.js';

const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
test('initial menu waits for products/options and promotions, starting both requests together',async()=>{
  const menu=deferred(),promotions=deferred(),started=[];let settled=false;
  const pending=loadInitialMenu({loadMenu:()=>{started.push('menu');return menu.promise;},loadPromotions:()=>{started.push('promotions');return promotions.promise;}}).then((value)=>{settled=true;return value;});
  assert.deepEqual(started,['menu','promotions']);
  menu.resolve({menu:[{id:'menu',items:[{name:'Torta'}]}],source:'supabase'});
  await Promise.resolve();await Promise.resolve();assert.equal(settled,false);
  promotions.resolve([{name:'Promo'}]);
  const result=await pending;assert.equal(result.menu[0].items[0].name,'Torta');assert.equal(result.promotions[0].name,'Promo');
});
test('a real empty menu is a successful load rather than a loading or network error',async()=>{
  const result=await loadInitialMenu({loadMenu:async()=>({menu:[],source:'supabase'}),loadPromotions:async()=>[]});
  assert.deepEqual(result.menu,[]);
});
test('menu failures surface immediately even if the promotions request never finishes',async()=>{
  await assert.rejects(loadInitialMenu({loadMenu:async()=>({menu:[],error:new Error('Network failed')}),loadPromotions:()=>new Promise(()=>{})}),/Network failed/);
});
test('a promotions error prevents showing a partial menu with stale prices',async()=>{
  await assert.rejects(loadInitialMenu({loadMenu:async()=>({menu:[{name:'Torta'}]}),loadPromotions:async()=>{throw Error('Promotions unavailable');}}),/Promotions unavailable/);
});
test('slow requests time out and a fresh retry can complete without waiting for the old request',async()=>{
  const old=deferred();
  await assert.rejects(loadInitialMenu({loadMenu:()=>old.promise,loadPromotions:async()=>[],timeoutMs:10}),/tardando/);
  const fresh=await loadInitialMenu({loadMenu:async()=>({menu:[{name:'Nuevo'}]}),loadPromotions:async()=>[]});
  old.resolve({menu:[{name:'Viejo'}]});await Promise.resolve();
  assert.equal(fresh.menu[0].name,'Nuevo');
});
test('aborting a previous load rejects it and an already aborted load starts no requests',async()=>{
  const controller=new AbortController();
  const pending=loadInitialMenu({loadMenu:()=>new Promise(()=>{}),loadPromotions:async()=>[],signal:controller.signal});
  controller.abort();await assert.rejects(pending,{name:'AbortError'});
  let calls=0;
  await assert.rejects(loadInitialMenu({loadMenu:()=>{calls++;},loadPromotions:()=>{calls++;},signal:controller.signal}),{name:'AbortError'});
  assert.equal(calls,0);
});
