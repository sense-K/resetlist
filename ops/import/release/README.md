# 리세리스트 서버리스 수집기

기존 관리자 화면의 게임 관리, 신작 대시보드를 그대로 쓴다. Supabase Cron의 rl-catalog가 매분 대기 작업을 확인한다. 새벽 5시(한국 시간)부터 활성 프로필을 순차 처리하고 신작은 12시간마다 확인한다. 요청이 없는 시간에는 Cloudflare를 호출하지 않는다. 도감이나 이미지가 많으면 여러 분에 나눠 처리한다. 무료 사용 범위는 계정 전체의 사용량에 따라 달라진다.

## 배포 확인

[최초 설치 실행 기록](https://github.com/sense-K/resetlist/actions/runs/53074357025)에 운영 점검 결과가 있다. Cloudflare Pages 프로젝트 이름은 rl-catalog-e87528f3038d다. 설치와 기존 자동 동기화 워크플로는 중복 방지를 위해 껐다. 사이트 배포와 무관하다.

최초 점검에서 Steam 두 목록과 서브컬처 일정표에서 응답이 있었고 App Store 검색 세 건은 비었거나 조회에 실패했다. 관리자 화면의 최근 확인 시각과 오류 목록을 참고한다. 각 게임의 실제 추가 건수는 미리보기 후보 수와 다를 수 있다.

## 운영 원리

* Supabase가 pg_net으로 별도 Cloudflare Pages 프로젝트에 읽기 작업을 보낸다. 수집기는 공개 도감, 기존 캐릭터 정보와 수집에 필요한 설정만 읽는다. 판매글이나 사용자 정보는 포함하지 않는다. DB 비밀번호, Cloudflare 관리 키, Supabase 관리 토큰은 런타임에 필요 없다.
* Cloudflare는 호출 키의 해시만 갖는다. 실제 호출 키는 외부 접근을 차단한 rl.catalog_http에 있다. 점검할 때는 아래 열만 조회한다. 테이블 전체를 출력하지 않는다.
* 응답은 DB가 다음 실행 때 처리한다. 관리자 취소, 설정 변경, 캐릭터 변경 시 이전 결과를 반영하지 않는다. 오류가 난 활성 프로필은 30분 후 한 번 더 시도하고 다음 정기 실행으로 넘긴다. 후보 보류, 실패 게임, 출처 누락은 관리자 화면에서 확인한다.
* 새 게임은 미리보기를 검토한 다음 승인한다. 도감 주소를 직접 입력할 때는 허용한 HTTPS 출처여야 한다. 호스트 목록은 ../edge/net-edge.mjs에 있다. 새 이미지에는 형식을 검사한 공개 원본 URL을 사용한다. 원본 삭제나 외부 링크 차단으로 이미지가 안 보일 수 있다. 기존 직접 등록한 파일은 유지한다. 자료 사용 권한은 별도로 확인한다.
* 배포 작업은 전용 브랜치에서 한 번만 실행한다. 기존 GitHub 정기 수집, Docker, Supabase Edge 설치 도구는 같이 실행하지 않는다. 운영 사이트는 수집기와 별개 프로젝트다.

## 점검용 SQL

```sql
select active,schedule from cron.job where jobname='rl-catalog';
select live,sent,last_check,last_result,request_id is not null as pending
from rl.catalog_http where id=1;
select checked,errors,due from public."RadarStatus";
select g.slug,s.kind,s.enabled,s.checked,s.failures,s.notice,s.due,s.request
from public."CharacterSync" s join public."Game" g on g.id=s.game_id order by s.checked desc nulls last;
```

예약만 멈추려면 Supabase SQL에서 아래 첫 줄을 실행한다. 이미 처리한 데이터는 유지된다. 재개 시 마지막 줄을 따로 실행한다.

```sql
select cron.alter_job(jobid,active:=false) from cron.job where jobname='rl-catalog';
-- select cron.alter_job(jobid,active:=true) from cron.job where jobname='rl-catalog';
```

## 로컬 검증

Node.js 24에서 bash ops/import/release/build.sh를 실행한다. 의존성을 설치하고 빌드한 뒤 임시 PostgreSQL과 Cloudflare workerd에서 인증, 미리보기, 취소, 분할 처리, 승인, 중복 방지를 검사한다. 이 검증은 운영 DB에 접속하지 않는다.

## 신작 캐릭터 자동 탐색

* 수집 주소가 비어 있으면 전용 도감을 우선한다. 새 게임은 신작 일정표나 스토어에서 이름이 일치하는 공식 사이트를 찾고, 영문명이 있으면 Fandom, wiki.gg, Prydwen의 도감도 확인한다. 허용 도메인은 `../web-origins.mjs`에 있다. 페이지 제목과 게임명을 대조하고 공개 HTML과 내장 JSON만 읽는다. 스크립트 실행이나 로그인, 차단 우회는 하지 않는다.
* 자동 탐색에서는 이름과 초상이 있는 한국어 목록 3명 이상을 우선한다. 찾지 못하면 한국어 게임명과 영문명으로 공개 저장소의 위키·공략 데이터도 찾는다. 일반 게임은 선택한 주소를 저장해서 승인 때와 정기 갱신 때 다시 사용한다. 출처를 다시 찾으려면 수집 주소를 비우고 캐릭터 찾기를 누른다.
* 아주르 프로밀리아는 넥슨 공식 페이지와 promi.gg, 한국어 도감·공략, 위키를 확인한다. 숫자 코드로 자료를 연결하고 같은 이름의 페이지 사진을 보조 후보로 쓴다. 이름이 충돌하거나 출시 정보가 불확실하면 보류하고 다음 갱신 때 다시 확인한다. 운영자 승인과 거래소 공개는 각각 별도다.
* 이 디렉터리에서 `node build.mjs && node live-promilia.mjs`로 공개 자료를 이용한 읽기 전용 테스트를 실행한다. 테스트는 두 패키지의 의존성 설치가 필요하다. 운영 키나 GitHub Actions는 필요 없다. 미리보기, 모의 승인, 초상 디코딩과 중복, 재동기화를 확인한다. 외부 접속 제한과 원본 변경에 따라 결과가 달라질 수 있다.

## 신규 게임 아이콘

관리자가 아이콘을 비워 둔 신규 게임은 등록 직후 전용 대기열에 들어간다. 기존 rl-catalog가 매분 확인하며 캐릭터 승인과 독립적으로 App Store, Google Play, Steam의 게임명과 아이콘을 확인한다. 이름이 맞는 앱이 여러 개이거나 이미지 검증이 실패하면 그 결과는 쓰지 않는다. 첫 실패 후 30분, 이후 하루 간격으로 재시도하고 장기 미확인은 주 1회로 줄인다. 관리자가 이미 설정한 값은 유지한다. 대기열은 운영 DB의 rl.game_icon_jobs에서 점검한다.
