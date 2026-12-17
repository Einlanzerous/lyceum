<script setup lang="ts">
import { useId } from 'vue'

// The Lyceum bookshelf mark without its tile (LYCM-143); mirrors
// brand/lyceum-mark.svg. The bands and diamond are masked out so they show the
// surface behind. The diamond is an easter egg: leave it faint.
const id = useId()
const brass = `${id}-brass`
const cuts = `${id}-cuts`
</script>

<template>
  <svg class="brand-mark" viewBox="13 15.5 74 74" aria-hidden="true">
    <defs>
      <linearGradient :id="brass" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#e6c07a" />
        <stop offset="1" stop-color="#b0803a" />
      </linearGradient>
      <mask :id="cuts" maskUnits="userSpaceOnUse" x="0" y="0" width="100" height="100">
        <rect width="100" height="100" fill="#fff" />
        <path d="M17 35h12M68 37h13M68 71h13" stroke="#000" stroke-width="2" />
        <path d="M45 27h20M45 71h20" stroke="#000" stroke-width="1.6" />
        <rect
          x="50.34"
          y="53.04"
          width="9.32"
          height="9.32"
          rx="2"
          transform="rotate(45 55 57.7)"
          fill="none"
          stroke="#000"
          stroke-width="1.6"
          opacity=".8"
        />
      </mask>
    </defs>
    <g :mask="`url(#${cuts})`" :fill="`url(#${brass})`">
      <rect x="17" y="28" width="12" height="50" rx="2" />
      <rect x="32" y="36" width="10" height="42" rx="2" />
      <rect x="45" y="20" width="20" height="58" rx="2" />
      <rect x="68" y="30" width="13" height="48" rx="2" />
    </g>
    <rect x="13" y="80" width="74" height="5" rx="2.5" fill="#e6c07a" opacity=".6" />
  </svg>
</template>

<style scoped>
.brand-mark {
  flex: none;
  width: 22px;
  height: 22px;
}
</style>
