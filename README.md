# music-ratings
## 허브 문서 연결

- 앨범 `#album=<id>`, 곡 `#track=<id>`, 아티스트 `#artist=<key>` 주소로 기존 상세 시트를 연다.
- 연결된 문서와 문단 선택은 Tailscale에서 형진 기기로 확인될 때 표시한다. 앱 메뉴와 상세의 허브 연결 설정은 브라우저에 저장한 같은 주소를 쓴다.
- 앨범·곡·아티스트에 `hubRefs`를 선택적으로 저장한다. 각 연결은 `path`, `title`, `folder`, `docKind`, `updatedAt`, `importedAt`을 쓴다. 미리보기는 저장하지 않으며 선택한 발췌만 기존 평·메모로 저장한다.
- 허브 서버용 읽기 전용 Worker는 [mcp](mcp/)에 있다.

## 명예의 전당

- 직접 고른 앨범을 거는 전체 화면 전시. 주소는 `#hall`, 보는 방식은 전시관·포스터·레코드 세 가지다.
- `settings.hall: [{id, note}]`에 앨범 id와 한 줄 소개를 거는 순서대로 저장하고, `settings.hallLook`에 `wall`·`poster`·`record`를 저장한다. 예전 버전 화면은 모르는 최상위 필드를 저장할 때 버리므로 `settings` 안에 둔다.
- 점수는 직접 매긴 앨범 점수가 있을 때만 보인다. 곡 평균은 쓰지 않는다. 배경색은 커버에서 뽑는다.
