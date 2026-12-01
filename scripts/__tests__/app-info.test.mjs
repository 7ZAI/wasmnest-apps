import test from 'node:test'
import assert from 'node:assert/strict'

import { appInfo, assertDisplayNameParity, listSlugs } from '../ci/app-info.mjs'

const end = (name, nameI18n) => ({ end: 'desktop', name, nameI18n })

test('assertDisplayNameParity 接受双端一致的名称与本地化映射', () => {
  assert.doesNotThrow(() =>
    assertDisplayNameParity([
      end('File Transfer', { 'zh-CN': '文件传输', en: 'File Transfer' }),
      { ...end('File Transfer', { en: 'File Transfer', 'zh-CN': '文件传输' }), end: 'mobile' },
    ]),
  )
})

test('assertDisplayNameParity 拒绝双端 name 不一致', () => {
  assert.throws(
    () => assertDisplayNameParity([end('File Transfer'), { ...end('文件传输'), end: 'mobile' }]),
    /name 不一致/,
  )
})

test('assertDisplayNameParity 拒绝双端 nameI18n 不一致', () => {
  assert.throws(
    () =>
      assertDisplayNameParity([
        end('File Transfer', { 'zh-CN': '文件传输', en: 'File Transfer' }),
        { ...end('File Transfer', { 'zh-CN': '文件传输', en: 'Transfer' }), end: 'mobile' },
      ]),
    /nameI18n 不一致/,
  )
})

test('assertDisplayNameParity 要求本地化映射覆盖 zh-CN 与 en', () => {
  assert.throws(
    () => assertDisplayNameParity([end('File Transfer', { 'zh-CN': '文件传输' })]),
    /缺少非空 en/,
  )
})

test('所有工程双端展示名保持一致', () => {
  for (const slug of listSlugs()) {
    assert.doesNotThrow(() => appInfo(slug), slug)
  }
})

test('随包应用清单声明双语展示名', () => {
  assert.deepEqual(appInfo('file-transfer').ends[0].nameI18n, {
    'zh-CN': '文件传输',
    en: 'File Transfer',
  })
  assert.deepEqual(appInfo('news').ends[0].nameI18n, {
    'zh-CN': '新闻',
    en: 'News',
  })
  assert.deepEqual(appInfo('lanbitou').ends[0].nameI18n, {
    'zh-CN': '烂笔头',
    en: 'Lanbitou',
  })
})
