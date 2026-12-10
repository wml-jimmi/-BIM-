<script setup lang="ts">
import { ref } from 'vue';
import { write } from './api';
import { account, type User } from './session';
import { appearance, defaultBrandLockup } from './appearance';
const username = ref('');
const password = ref('');
const busy = ref(false);
const error = ref('');
async function login() {
  busy.value = true;
  error.value = '';
  try {
    account.value = await write<User>('access/login', 'POST', { username: username.value, password: password.value });
    password.value = '';
  } catch (reason) { error.value = (reason as Error).message; }
  finally { busy.value = false; }
}
</script>
<template>
  <main class="platform-login">
    <form class="panel" @submit.prevent="login">
      <img class="login-brand" :class="{ 'login-brand-custom': appearance.logo }" :src="appearance.logo || defaultBrandLockup"
        :alt="appearance.logo ? '品牌标识' : '广东省建筑科学研究院集团股份有限公司'">
      <h1>幕墙深化设计管理平台</h1>
      <p class="muted">登录后查看已授权的项目和审批待办。</p>
      <label>账号<input v-model.trim="username" required autocomplete="username" /></label>
      <label>密码<input v-model="password" type="password" required autocomplete="current-password" /></label>
      <p v-if="error" class="form-message" role="alert">{{ error }}</p>
      <button class="button primary" :disabled="busy">{{ busy ? '正在登录…' : '登录' }}</button>
    </form>
  </main>
</template>
<style scoped>
.platform-login { min-height: 100dvh; display: grid; place-items: center; padding: 18px; background: var(--cream); }
.platform-login .panel { width: min(455px, 100%); padding: 26px; }
.login-brand { display: block; width: min(100%, 360px); height: auto; object-fit: contain; object-position: left center; }
.login-brand-custom { width: min(100%, 160px); height: 44px; }
.platform-login h1 { font-size: 24px; margin: 12px 0 5px; }
.platform-login label { display: grid; gap: 5px; margin: 13px 0; }
.platform-login input { padding: 9px; border: 1px solid var(--line-strong); border-radius: 8px; }
</style>
