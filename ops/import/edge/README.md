# 리세리스트 서버리스 수집기

이 묶음은 리세리스트 프로젝트 ltcibadxwkupwjikqzik 전용입니다. 기존 운영 DB와 관리자 화면을 사용합니다. PC는 설치할 때만 켜 두면 됩니다. 이 묶음을 정적 사이트에 업로드하지 마세요.

## 한 번만 설정하기

1. [Node.js](https://nodejs.org/) 22 이상을 설치하고 압축을 푼 뒤 install.mjs가 있는 폴더에서 터미널을 여세요. Windows는 파일 탐색기 주소창에 powershell을 입력하고 Enter를 누르면 됩니다.
2. [Supabase 계정 토큰](https://supabase.com/dashboard/account/tokens)에서 짧은 기간만 유효한 토큰을 만드세요. 설치 과정에서 Supabase 관리 API로 함수와 보안 설정, DB 예약을 등록하는 데 사용합니다. 토큰은 이 PC의 숨김 입력창에만 넣고 채팅, 저장소, 웹 페이지에 공유하지 마세요. 설치 파일에 토큰 또는 DB 비밀번호는 들어 있지 않습니다.
3. 아래 명령을 실행하고 입력 요청이 뜨면 토큰을 붙여 넣은 후 Enter를 누르세요. 입력 내용은 표시되지 않습니다.

```sh
node install.mjs prepare
```

자동으로 rl-catalog 함수와 임시 데이터 테이블을 만들고 무작위 호출 키를 Edge Secrets와 Vault에 등록합니다. 함수의 인증과 DB 및 이미지 버킷 연결을 확인합니다. 이 단계에서는 정기 수집과 캐릭터 반영이 시작되지 않습니다. 실패하면 기존 예약을 그대로 두세요.

4. 기존 수집기가 켜진 상태에서 `node install.mjs probe`를 실행하세요. 스타레일 도감, 이미지 변환, 신작 출처별 조회를 저장 없이 확인합니다. null인 출처는 접속 또는 파싱에 실패한 것입니다. 연결 확인 성공 후 [기존 Auto Character Sync](https://github.com/sense-K/resetlist/actions/workflows/auto-sync.yml)의 메뉴에서 Disable workflow를 선택하세요. 실행 중인 작업이 끝났는지 확인하세요. 기존 Docker 수집기나 수동 일괄 가져오기도 동시에 실행하지 마세요.
5. 아래 명령을 실행하고 같은 토큰을 입력하세요. 승인된 도감과 이미지의 이용 권한을 확인한 뒤 시작하세요. 필요한 게임만 [관리자](https://resetlist.kr/admin/) 게임 관리에서 활성화하세요.

```sh
node install.mjs start
```

6. 관리자 → 신작 대시보드의 최근 확인 시각과 게임 관리 결과를 확인한 후 설치에 쓴 계정 토큰을 폐기하세요. 계정 토큰을 폐기해도 이미 등록된 예약은 유지됩니다. 수집 중에 설치 프로그램을 반복 실행할 필요는 없습니다.

## 동작과 한도

- Supabase Cron이 매분 기한과 대기 요청을 확인합니다. 작업이 있을 때만 Edge Function으로 요청합니다. 정기 동기화는 한국 시간 오전 5시부터, 신작 확인은 12시간마다 진행합니다. 고정된 단일 예약은 31일 내내 매분 작업이 있어도 44,640회입니다. 다른 함수의 호출, 저장 공간과 전송량도 함께 확인하세요. 무료 범위는 사용량과 가입한 요금제에 따라 달라집니다.
- 첫 시작부터 활성 게임은 실제로 저장됩니다. 새 출처는 관리자 → 게임 관리에서 비공개 등록 후 미리보기 결과를 검토하고 승인하면 동기화됩니다. 변경이 감지되면 재검토합니다. 원본 목록이 크게 줄거나 갑자기 늘면 반영을 보류합니다.
- 별도 브라우저를 실행하지 않습니다. 림버스와 카제나는 공개 데이터만 사용합니다. 외부 출처 장애나 브라우저 전용 데이터는 누락될 수 있습니다. 이미지 원본은 최대 4MB·400만 화소, PNG·JPEG·WebP·GIF를 지원합니다. 이미지를 한 번에 최대 4개씩 변환하므로 대량 도감은 여러 시간이 걸릴 수 있습니다. 외부 API 접속이나 CPU 한도 오류가 지속되면 관리자의 게임별 중지를 이용하세요.
- 기본 출처는 net-edge.mjs에 있습니다. 새 도감과 이미지 호스트는 허용된 공개 호스트만 사용하세요. 필요한 경우 Edge Function의 CATALOG_ORIGINS 비밀값에 관리자가 신뢰하고 재사용을 허락받은 호스트명을 쉼표로 구분해 추가합니다. URL이나 토큰을 넣지 마세요. 공개 접근이 곧 광고·상업적 이용 허가를 의미하지 않습니다.
- 선택 사항으로 Edge Secrets에 CATALOG_DISCORD_WEBHOOK을 추가하면 새 게임과 수집기 오류를 알립니다. 유료 AI 검색은 설정할 필요가 없습니다.
- Supabase에 기본 제공되는 SUPABASE_DB_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, Vault, pg_cron, pg_net이 필요합니다. 익명 API 키는 설치 인증에 사용할 수 없습니다.

## 중지와 복원

```sh
node install.mjs stop
```

예약만 해제합니다. 진행 중인 호출이 끝난 뒤 기존 Actions가 필요하면 Enable workflow로 되돌리세요. 이미 저장한 캐릭터와 게임은 유지됩니다. 다시 시작하려면 start만 실행하세요.

## 소스 검증

배포용 파일은 supabase/functions/rl-catalog/index.js입니다. 개발 환경에서 ops/import 및 ops/import/edge 폴더에 각각 npm ci를 실행하고 edge에서 bash verify.sh를 실행하면 빌드와 모의 검증을 합니다. 실제 프로젝트에 배포되지 않습니다.
