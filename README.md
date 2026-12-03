# music-ratings
## 허브 문서 연결

- 앨범 `#album=<id>`, 곡 `#track=<id>`, 아티스트 `#artist=<key>` 주소로 기존 상세 시트를 연다.
- 연결된 문서와 문단 선택은 Tailscale에서 형진 기기로 확인될 때 표시한다. 앱 메뉴와 상세의 허브 연결 설정은 브라우저에 저장한 같은 주소를 쓴다.
- 앨범·곡·아티스트에 `hubRefs`를 선택적으로 저장한다. 각 연결은 `path`, `title`, `folder`, `docKind`, `updatedAt`, `importedAt`을 쓴다. 미리보기는 저장하지 않으며 선택한 발췌만 기존 평·메모로 저장한다.
- 허브 서버용 읽기 전용 Worker는 [mcp](mcp/)에 있다.
