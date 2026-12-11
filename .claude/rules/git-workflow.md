# Git 작업 규칙

자세한 절차: `docs/git_workflow.md`

## 저장소
- 저장소는 루트 `stock_app/.git` 하나뿐이다. 하위 폴더(`uv init` 이 만드는 `backend/.git` 등)에 중첩 저장소가 생기면 지운다.
- `git add` 는 경로를 지정해서 한다. `git add -A`·`git add .` 를 쓰지 않는다.
- 커밋하지 않는 파일: `.serena/project.yml`, `.codex/`, `.github/hooks/`, `.claude/settings.local.json`, `.env*`(예시 `.env.example` 제외), `mobile/secrets/`.
- 커밋 메시지는 conventional 접두사(`feat`·`fix`·`docs`·`chore` …) + 한국어 설명.

## 브랜치
- 새 작업은 dev 에서 갈라진다: 기능 `feature/<기능>`, 버그 `fix/<내용>`, 문서만 `docs/<내용>`, 화면만 `ui/<화면>`.
- 기능 단위가 완성되고 테스트가 통과하면 요청을 기다리지 않고 커밋한다. 실패하거나 검증하지 않은 코드는 커밋하지 않는다.
- 끝나면 dev 에 `--no-ff` 로 머지한다(기능 하나 = 머지 커밋 하나, 되돌리기는 `git revert -m 1`). 머지 제목은 `Merge <브랜치>: <한국어 설명>`, 화면 변경이면 제목에 `[UI]`.
- 로직·API 는 옛 화면과 호환되게 먼저 머지하고, 화면은 따로 머지한다(화면만 되돌릴 수 있게).
- 정리(worktree·브랜치 삭제)는 머지와 테스트가 성공했을 때만 한다.
- push 는 사용자가 요청할 때만 한다.

## 여러 세션이 같은 폴더를 쓴다
- 다른 세션이 같은 폴더에서 브랜치를 바꾸며 작업한다. 작업 시작과 커밋 직전에 `git branch --show-current` 로 확인한다.
- 공유 폴더에서 `git stash`·`git checkout <브랜치>`·`git checkout --`·`git reset` 을 쓰지 않는다. 남의 미커밋 작업을 건드린다.
- 기능 작업은 `git worktree add ../wt-<이름> -b <브랜치> dev` 에서 한다. 끝나면 `git worktree remove`.
- worktree 에는 `node_modules`·`.venv` 가 없다. 프론트는 메인 폴더의 `node_modules` 를 **절대경로** 심볼릭 링크로 연결하고, 커밋 전에 링크가 스테이징되지 않았는지 확인한다(`.gitignore` 의 `node_modules/` 는 링크를 거르지 못한다).

## docs
- `docs/` 에 커밋되지 않은 변경이 있으면 내용을 읽고, 진행할 작업이 있는지 확인한 뒤 함께 커밋한다.
