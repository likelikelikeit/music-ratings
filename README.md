# music-ratings
## 허브 문서 연결

- 앨범 `#album=<id>`, 곡 `#track=<id>`, 아티스트 `#artist=<key>` 주소로 상세 창을 연다.
- 앨범과 곡 창의 모양은 메뉴의 `설정`에서 바꾼다. `settings.winLook`에 `split`(두 칸, 기본)·`tabs`(탭)·`cover`(큰 커버)·`jacket`(재킷)을 저장한다. 내용과 동작은 `renderRecSheet` 하나이고 모양마다 배치만 다르다.
- `설정`의 `리퀴드 글래스`(`settings.winGlass`, 기본 꺼짐)를 켜면 창이 뒤 화면을 비춘다. 가장자리 굴절은 크로미움에서만 보이고 다른 브라우저는 흐림만 쓴다.
- 점수 슬라이더 모양도 `설정`에서 바꾼다. `settings.slider`에 `SLIDERS`의 열쇠(`fader`·`bar`·`hatch`·`wave`·`meter`·`dial`·`record`·`string`·`piano`·`staff`·`number`·`fill`)를 저장하고, 없으면 `record`다. `wave`는 장식 무늬이고 음원 파형이 아니다.
- 연결된 문서와 문단 선택은 Tailscale에서 형진 기기로 확인될 때 표시한다. 앱 설정과 상세의 허브 연결 설정은 브라우저에 저장한 같은 주소를 쓴다.
- 앨범·곡·아티스트에 `hubRefs`를 선택적으로 저장한다. 각 연결은 `path`, `title`, `folder`, `docKind`, `updatedAt`, `importedAt`을 쓴다. 미리보기는 저장하지 않으며 선택한 발췌만 기존 평·메모로 저장한다.
- 허브 서버용 읽기 전용 Worker는 [mcp](mcp/)에 있다.

## 명예의 전당

- 직접 고른 앨범을 거는 전체 화면 전시. 주소는 `#hall`, 보는 방식은 전시관·포스터·레코드 세 가지다.
- `settings.hall: [{id, note}]`에 앨범 id와 한 줄 소개를 거는 순서대로 저장하고, `settings.hallLook`에 `wall`·`poster`·`record`를 저장한다. 예전 버전 화면은 모르는 최상위 필드를 저장할 때 버리므로 `settings` 안에 둔다.
- 점수는 직접 매긴 앨범 점수가 있을 때만 보인다. 곡 평균은 쓰지 않는다. 배경색은 커버에서 뽑는다.

## 시상

- `awards: [{year, phase, cats}]`에 연도와 구간(`full`·`H1`·`H2`)마다 따로 저장한다. 부문은 `{id, name, entity, nominees, winner, note}`다.
- 수상을 정하면 후보와 수상작에 그때의 제목·커버·점수를 `snap`으로 저장한다. 나중에 점수를 바꾸거나 작품을 삭제해도 수상 기록은 그대로다. 수상을 취소하면 `snap`을 지우고 지금 점수로 돌아간다.
- 아티스트 점수는 시상 기간에 발매된 곡의 평균이다. 앨범 자동 후보는 싱글(3곡 이하)을 빼고, 직접 매긴 점수가 없으면 절반 이상(3곡 이상) 평가한 앨범의 곡 평균을 쓴다.

## 국문 제목

- `title`은 언제나 원래 제목(대부분 영문)이고, 국문 제목은 `titleKo`에 따로 저장한다. 매칭·가져오기에는 `title`만 쓴다.
- `설정`의 `제목`(`settings.titleLang`)으로 화면 제목을 바꾼다. 국문 제목이 없으면 원래 제목이 나온다. 검색은 늘 둘 다 된다.
- iTunes 조회는 제목을 영문으로만 주므로 `mcp/` Worker의 `/ko`로 애플 뮤직 한국어 페이지를 읽는다. 주소는 `settings.worker`에 저장한다. 앨범을 추가하면 자동으로 채우고, 기존 앨범은 `국문 제목 일괄 채우기`로 확인한 뒤 저장한다.
- 애플의 아티스트 번호(`settings.appleArtist`)가 같으면 이름이 달라도 합친다. 직접 분리한 이름(`settings.aliasSkip`)은 자동으로 합치지 않는다.
- 묶은 아티스트는 앨범, 곡, 통계, 시상, 명예의 전당에서도 아티스트 화면에서 정한 이름(`settings.artistName`)으로 보여준다. 저장된 앨범과 곡의 이름은 바꾸지 않는다.
