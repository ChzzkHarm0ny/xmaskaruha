# 설치
1. GitHub 새 저장소에 index.html, app.js, firebase-config.js 업로드. Settings > Pages에서 main / root 선택.
2. 기존 goldenbellchzzk Firebase Authentication > Sign-in method에서 Google 활성화. Authorized domains에 GitHub Pages 호스트(예: username.github.io) 추가.
3. Realtime Database Rules의 현재 규칙을 백업하고 제공된 database.rules.json의 christmasRaffle 및 christmasRaffleAdmins 두 항목만 기존 rules에 병합. 제공 파일은 첨부 골든벨 규칙을 기반으로 한 예시이며 실제 운영 규칙과 다를 수 있음.
4. 두 운영자가 사이트에서 Google 로그인. 표시된 각 UID를 Firebase 콘솔 Realtime Database Data에서 /christmasRaffleAdmins/<UID> = true (Boolean)로 추가. 새로고침하면 접근 가능. 관리자 목록은 클라이언트에서 수정 불가.
5. 팀 등록 후 승패 지정. 모든 팀 결과 확정 후 추첨 시작. 추첨 시작은 선물 공개 및 등록 마감이며 다음 선물 추첨 버튼으로 개별 추첨. 7명 미만이면 남은 선물 미배정. 마지막 미당첨자는 커피 지급. 중복 닉네임은 등록 불가(1인 1회 참가 가정).

데이터는 /christmasRaffle에만 저장. 동시 변경은 revision 및 Firebase transaction으로 충돌 방지. 운영자에게는 전체 추첨 데이터 수정 권한이 있으므로 신뢰할 수 있는 계정만 승인. 선물 가림은 화면 연출이며 소스코드에는 경품명이 포함됨. 실제 Firebase 접속 및 두 계정 테스트는 설정 후 필요.
