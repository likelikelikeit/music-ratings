# 음악 기록 MCP

채팅과 Agent Workshop이 쓰는 읽기 전용 Cloudflare Worker다. GitHub에서 음악 기록 원문을 읽고 1분간 캐시한다. 앱에서 갱신한 내용을 바로 보려면 `refresh`를 쓴다.

- `guide`, `search`, `top`, `get`, `stats`, `recent`, `unrated`, `honors`, `refresh`
- `top`의 `flag`로 과소평가(`hidden`)나 과대평가(`over`)를 모아 본다.
- `honors`는 명예의 전당과 시상을 조회한다. `type`으로 범위를 고르고 `year`로 시상 연도를 거른다.

Worker 시크릿은 Bearer 인증용 `MCP_KEY`, 비밀 경로용 `MCP_PATH`, GitHub 읽기용 `MUSIC_TOKEN`이다. Streamable HTTP는 `/mcp`, 기존 SSE는 `/sse`와 `/messages`를 쓴다.

저장소 루트에서 `node --test mcp-library/index.test.mjs`로 가짜 데이터 시험을 실행한다.

배포는 이 폴더에서 `npx wrangler deploy --keep-vars`. 다른 곳에 있던 옛 원본으로는 배포하지 않는다.
