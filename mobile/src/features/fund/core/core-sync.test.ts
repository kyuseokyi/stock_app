// 펀드 core 사본 동기화 검사 — 기준(여기)과 web_client/src/lib/fundCore 가 같아야 한다.
// scripts/check-fund-core-sync.sh 와 같은 규칙(*.ts, *.test.ts 제외). 고칠 때는 기준을 고치고 `--write` 로 복사한다.
// (2026-12-16 use-fund-report.ts 수정 2건이 웹에 빠진 채 2주 지나 발견 — 수동 검사만으론 놓친다)
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const SRC = __dirname;
const DST = join(__dirname, '../../../../../web_client/src/lib/fundCore');
const sources = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).sort();

describe('펀드 core 웹 사본', () => {
  it('파일 목록이 같다', () => {
    expect(sources(DST)).toEqual(sources(SRC));
  });

  it.each(sources(SRC))('%s 내용이 같다 — 다르면 scripts/check-fund-core-sync.sh --write', (f) => {
    expect(readFileSync(join(DST, f), 'utf8')).toBe(readFileSync(join(SRC, f), 'utf8'));
  });
});
