import { describe, expect, it } from 'vitest'
import { dangerList, type FormState } from './AppVersionsPage'

const form = (over: Partial<FormState> = {}): FormState => ({
  latest_version: '1.4.0', min_supported_version: '1.2.0', force_update_enabled: false,
  store_url: 'https://play.google.com/store/apps/details?id=x', store_title: '업데이트', store_message: '새 버전',
  ota_policy: 'SILENT', ota_title: '', ota_message: '', is_maintenance: false, maintenance_message: '',
  ...over,
})

describe('AppVersionsPage dangerList', () => {
  it('최소 지원 버전을 올리면 구버전 차단 경고를 넣는다', () => {
    const list = dangerList(form({ min_supported_version: '1.3.0' }), '1.2.0')
    expect(list).toHaveLength(1)
    expect(list[0]).toContain('1.2.0 → 1.3.0')
  })

  it('같거나 내리면, 또는 저장값을 모르면 경고하지 않는다', () => {
    expect(dangerList(form(), '1.2.0')).toEqual([])
    expect(dangerList(form({ min_supported_version: '1.1.0' }), '1.2.0')).toEqual([])
    expect(dangerList(form({ min_supported_version: '1.3.0' }))).toEqual([])
  })

  it('기존 위험 항목(점검·강제 업데이트·강제 OTA)은 그대로', () => {
    expect(dangerList(form({ is_maintenance: true, force_update_enabled: true, ota_policy: 'MANDATORY' }), '1.2.0'))
      .toHaveLength(3)
  })
})
