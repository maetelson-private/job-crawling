# 이력 탭 편집기

노션처럼 쓰는 마크다운 편집기([Milkdown Crepe](https://milkdown.dev), MIT). 대시보드 CSP 때문에 CDN 없이 `dashboard/static/vendor/`에 묶어 둔다.

다시 묶기:

```
cd dashboard/editor && npm install && npm run build
```

`entry.js`는 파일을 쓴 모양에 가깝게 저장하도록 설정한다: 글머리 `-`, 표 칸 정렬 안 함, `7~8월`의 `~`는 취소선이 아님, `[확인 필요]`·`&` 이스케이프 제거.
