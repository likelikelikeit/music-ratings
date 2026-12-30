# 허브 음악 기록 API

음악 기록의 기존 `music-library-mcp`와 분리된 읽기 전용 카드 API다. 음악 기록의 비공개 데이터에서 카드에 필요한 필드만 반환한다. 기존 작업실 MCP 도구를 바꿀 필요가 없다.

Cloudflare Worker 설정 키는 `MCP_KEY`, `GITHUB_TOKEN`이다. 선택 설정은 `DATA_REPO`, `DATA_PATH`, `DATA_BRANCH`다. GitHub 토큰에는 음악 데이터 파일 읽기 권한을 사용한다. 허브 서버는 이 Worker 주소를 `pages.musicRatings.apiBase`에 설정한다.

- `GET /api/records?kind=&q=&artist=`로 목록 또는 같은 아티스트의 앨범·곡을 조회한다. `q`와 `artist`가 없으면 최근에 평가한 것부터 준다. 앨범이 있는 곡에는 앨범의 애플 번호와 순서(`albumAppleId`, `disc`, `no`)를 함께 준다.
- `GET /api/records/album|track|artist?id=`로 단건을 조회한다. 항목이 없으면 `404`와 `item_not_found` 코드를 반환한다.
- `GET /api/apple?kind=&appleId=&title=&artist=`는 Apple Music ID로 역조회한다. 과거에 ID가 저장되지 않은 곡은 제목·아티스트가 한 건일 때 연결한다.
- `GET /ko?id=<앨범 번호>`는 애플 뮤직 한국어 페이지에서 국문 앨범명·곡명과 아티스트 번호만 읽어 준다. 한국 스토어에 없는 번호는 미국 스토어에서 찾는다. 음악 기록 사이트에서만 부를 수 있고(Origin 확인) 키가 필요 없다. 비공개 데이터는 읽지 않는다.
- `GET /artist?id=<아티스트 번호>`는 애플 뮤직 아티스트 페이지에서 이름과 사진 주소만 읽어 준다. 사진이 없으면 `photo`는 `null`이다. 부르는 조건은 `/ko`와 같다.
- 국문 제목이 있으면 `titleKo`로 함께 반환하고, 검색과 역조회에도 쓴다.
- 데이터 API는 Bearer 인증을 사용하며 브라우저 CORS를 제공하지 않는다. Worker와 데이터 저장소에 볼트 원문을 쓰는 경로는 없다.

가짜 데이터로 검사하려면 이 폴더에서 `node --test index.test.mjs`를 실행한다.
