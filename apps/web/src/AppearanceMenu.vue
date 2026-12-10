<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { activeTheme, appearance, appearanceStorageError, brandMark, resetAppearance, themes } from './appearance';
import UiIcon from './UiIcon.vue';
import './appearance.css';
import './appearance-layouts.css';

const panel = ref<HTMLDialogElement>();
const trigger = ref<HTMLButtonElement>();
const upload = ref<HTMLInputElement>();
const open = ref(false);
const error = ref('');
const loading = ref(false);
const accents = [{name:'钢蓝',color:'#234675'},{name:'钴蓝',color:'#2454d6'},{name:'海蓝',color:'#175789'},{name:'晴蓝',color:'#1975a8'},{name:'靛蓝',color:'#3042a2'}];

async function show() {
  open.value = true;
  error.value = '';
  await nextTick();
  if (!panel.value?.open) panel.value?.showModal();
}
function close() { panel.value?.close(); }
function afterClose() {
  open.value = false;
  trigger.value?.focus();
}
async function setLogo(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || loading.value) return;
  error.value = '';
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 4*1024*1024) {
    error.value = '请选择 4 MB 以内的 PNG、JPEG 或 WebP 图片。';
    return;
  }
  loading.value = true;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1,220/Math.max(bitmap.width,bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(bitmap.width*scale));
    canvas.height = Math.max(1,Math.round(bitmap.height*scale));
    const context = canvas.getContext('2d');
    if (!context) { bitmap.close(); throw new Error(); }
    context.drawImage(bitmap,0,0,canvas.width,canvas.height);
    bitmap.close();
    appearance.value.logo = canvas.toDataURL('image/webp',.88);
  } catch {
    error.value = '无法读取此图片，请更换 Logo 文件。';
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <button ref="trigger" type="button" class="button compact appearance-trigger" aria-label="外观设置"
    aria-haspopup="dialog" :aria-expanded="open" @click="show"><UiIcon name="appearance" :size="17" /><span>外观</span></button>
  <Teleport to="body">
    <dialog ref="panel" class="appearance-dialog" aria-labelledby="appearance-title" @close="afterClose" @click.self="close">
      <div class="appearance-card">
        <header class="appear-header">
          <div><h2 id="appearance-title">外观设置</h2><p>设置会保存在当前浏览器。</p></div>
          <button type="button" class="icon-button" aria-label="关闭外观设置" @click="close"><UiIcon name="close" :size="17" /></button>
        </header>
        <fieldset>
          <legend>主题与布局</legend>
          <div class="appear-options">
            <label v-for="theme in themes" :key="theme.id">
              <input v-model="appearance.theme" type="radio" name="appearance-theme" :value="theme.id">
              <span class="appear-option">
                <span class="theme-preview" :data-preview="theme.layout" :style="{'--sample-ink':theme.colors[0],'--sample-page':theme.colors[1],'--sample-surface':theme.colors[2]}" aria-hidden="true">
                  <i class="sample-header"></i><i class="sample-primary"></i><i class="sample-secondary"></i>
                  <i class="sample-body"><b></b><b></b><b></b></i>
                </span>
                <strong>{{ theme.name }}</strong><small>{{ theme.hint }}</small>
              </span>
            </label>
          </div>
        </fieldset>
        <fieldset>
          <legend>显示密度</legend>
          <div class="appear-options">
            <label v-for="option in [{id:'comfortable',name:'舒适',hint:'较宽的表格行距'},{id:'compact',name:'紧凑',hint:'同屏查看更多记录'}]" :key="option.id">
              <input v-model="appearance.density" type="radio" name="appearance-density" :value="option.id">
              <span class="appear-option"><strong>{{ option.name }}</strong><small>{{ option.hint }}</small></span>
            </label>
          </div>
        </fieldset>
        <fieldset>
          <legend>品牌主色</legend>
          <div class="appearance-colors">
            <label class="custom-accent"><input type="color" aria-label="自定义主色" :value="appearance.accent || activeTheme.colors[0]" @input="appearance.accent = ($event.target as HTMLInputElement).value"></label>
            <button v-for="item in accents" :key="item.color" type="button" class="accent-button" :style="{background:item.color}" :aria-label="item.name" :aria-pressed="appearance.accent === item.color" @click="appearance.accent=item.color"></button>
            <button type="button" class="button compact" @click="appearance.accent=''">使用主题色</button>
          </div>
        </fieldset>
        <fieldset>
          <legend>品牌 Logo</legend>
          <div class="appearance-logo">
            <img :src="brandMark" :alt="appearance.logo ? '自定义品牌标识' : '默认品牌标识 · 广东建科院'">
            <input ref="upload" type="file" accept="image/png,image/jpeg,image/webp" aria-label="品牌 Logo 文件" hidden @change="setLogo">
            <button type="button" class="button compact" :disabled="loading" @click="upload?.click()"><UiIcon name="upload" :size="15" />上传 Logo</button>
            <button v-if="appearance.logo" type="button" class="button compact" @click="appearance.logo=''">使用默认标识</button>
          </div>
        </fieldset>
        <p v-if="error || appearanceStorageError" class="form-message" role="alert">{{ error || '浏览器无法保存外观设置。' }}</p>
        <footer class="appear-footer">
          <button type="button" class="button compact" :disabled="loading" @click="resetAppearance">恢复默认</button>
          <button type="button" class="button primary compact" @click="close">完成</button>
        </footer>
      </div>
    </dialog>
  </Teleport>
</template>
