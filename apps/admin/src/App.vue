<template>
  <el-config-provider :locale="zhCn">
    <router-view v-slot="{ Component }">
      <transition name="page-fade" mode="out-in">
        <component :is="Component" />
      </transition>
    </router-view>
  </el-config-provider>
</template>

<script setup lang="ts">
import zhCn from 'element-plus/es/locale/lang/zh-cn';
</script>

<style>
/* 登录页与内页之间切换时的整体淡入淡出（内页内部的错峰入场由 Layout 的 motion 负责） */
.page-fade-enter-active,
.page-fade-leave-active { transition: opacity 0.16s ease, transform 0.16s ease; }
.page-fade-enter-from { opacity: 0; transform: translateY(4px); }
.page-fade-leave-to { opacity: 0; }
</style>
