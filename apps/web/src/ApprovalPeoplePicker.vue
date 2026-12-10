<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ApprovalStep, CopyStep } from './approval';
import type { User } from './session';

const props=defineProps<{step:ApprovalStep|CopyStep;people:User[];legacyLabel:string;submitter?:string}>();
const keyword=ref('');
const approval=computed(()=>'after' in props.step ? undefined : props.step);
const selected=computed(()=>props.step.direct ? props.step.accountIds ?? [] : []);
const unavailable=computed(()=>selected.value.filter(id=>!props.people.some(person=>person.id===id && person.enabled)));
const matches=computed(()=>{
  const query=keyword.value.trim().toLowerCase();
  return props.people.filter(person=>person.enabled && (!query || (person.name+' '+person.username).toLowerCase().includes(query)));
});

function toggle(id:string,checked:boolean) {
  const ids=checked?[...selected.value,id]:selected.value.filter(value=>value!==id);
  props.step.direct=true;
  props.step.role='';
  props.step.accountIds=ids;
  if (approval.value) delete approval.value.roles;
}
function setSign(mode:'any'|'all') {
  const node=approval.value;
  if (!node) return;
  node.sign=mode;
  if(mode==='all' && node.fields) {
    node.fields=Object.fromEntries(Object.entries(node.fields).map(([key,value])=>[key,value==='edit'?'read':value]));
  }
}
</script>

<template>
  <fieldset class="node-accounts">
    <legend>{{approval?'审批人':'抄送人'}}</legend>
    <p v-if="!step.direct" class="muted">当前沿用旧流程的「{{legacyLabel}}」岗位匹配。勾选账号即可改为直接指派。</p>
    <input v-model="keyword" type="search" :aria-label="approval?'搜索审批人':'搜索抄送人'" placeholder="搜索姓名或账号">
    <div class="account-options">
      <label v-for="id in unavailable" :key="id" class="unavailable">
        <input type="checkbox" checked @change="toggle(id,false)">
        {{people.find(person=>person.id===id)?.name ?? '原账号'}} · 账号停用或已移除，取消勾选可移除
      </label>
      <label v-for="person in matches" :key="person.id">
        <input type="checkbox" :checked="selected.includes(person.id)" :disabled="selected.length>=50 && !selected.includes(person.id)"
          @change="toggle(person.id,($event.target as HTMLInputElement).checked)">
        <span>{{person.name}} · {{person.username}}<small v-if="person.id===submitter"> · 模拟发起人</small></span>
      </label>
      <p v-if="!matches.length" class="muted">没有匹配的启用账号。</p>
    </div>
    <p v-if="step.direct" class="muted">已选 {{selected.length}} 人</p>
  </fieldset>
  <fieldset v-if="approval && (selected.length>1 || !step.direct)" class="node-accounts sign-picker">
    <legend>通过规则</legend>
    <label><input type="radio" :checked="approval.sign!=='all'" @change="setSign('any')">或签 · 一人通过</label>
    <label><input type="radio" :checked="approval.sign==='all'" @change="setSign('all')">会签 · 所有人通过</label>
  </fieldset>
</template>

<style scoped>
.node-accounts{display:grid;gap:6px;min-width:0;margin:0;padding:8px 10px;border:1px solid var(--line);border-radius:7px}
.node-accounts label{display:flex;align-items:flex-start;gap:6px;font-weight:normal}
.node-accounts input[type="checkbox"],.node-accounts input[type="radio"]{accent-color:var(--blue);width:auto}
.node-accounts input[type="search"]{width:100%;min-height:32px;padding:4px 8px;border:1px solid var(--line-strong);border-radius:6px}
.node-accounts legend{font-weight:650}
.node-accounts p{margin:0;font-size:12px}
.account-options{display:grid;gap:7px;max-height:180px;overflow:auto}
.unavailable{color:#8b4816}
.sign-picker{display:flex;flex-wrap:wrap;column-gap:16px}
</style>
