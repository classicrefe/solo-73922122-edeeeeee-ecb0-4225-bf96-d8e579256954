import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  test: {
    // dom.test.ts 通过文件顶部的 // @vitest-environment jsdom 声明环境，其余用例为 node
    include: ['tests/**/*.test.ts'],
    // 受限沙箱中默认 forks/threads 池在 worker 回收时会栈溢出；vmThreads 单线程稳定，
    // 普通开发环境同样适用，不影响断言结果
    pool: 'vmThreads',
    poolOptions: {
      vmThreads: { singleThread: true },
    },
  },
});
