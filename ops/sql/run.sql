-- 사이트 운영 상태 전수 조사 (읽기 전용)
-- 목적: Supabase / Resend 유료 유지 가치가 있는지 판단할 실제 숫자 확보
-- 주의: SELECT 만. UPDATE/INSERT/DELETE 없음.

\echo ''
\echo '════════════════════════════════════════════════════════════'
\echo ' ① 한눈에 보는 규모'
\echo '════════════════════════════════════════════════════════════'
SELECT
  (SELECT count(*) FROM auth.users)                                             AS "가입계정",
  (SELECT count(*) FROM "User")                                                 AS "User행",
  (SELECT count(*) FROM "Listing")                                              AS "판매계정",
  (SELECT count(*) FROM "Listing" WHERE status = 'active')                      AS "판매중",
  (SELECT count(*) FROM "Trade")                                                AS "거래",
  (SELECT count(*) FROM "Trade" WHERE status = 'completed')                     AS "거래완료",
  (SELECT count(*) FROM "Review")                                               AS "후기",
  (SELECT count(*) FROM "ListingView")                                          AS "조회기록";

\echo ''
\echo '════════════════════════════════════════════════════════════'
\echo ' ② 회원 — 언제 들어왔고, 지금 살아있나'
\echo '════════════════════════════════════════════════════════════'
\echo '--- 월별 가입 (auth.users 기준) ---'
SELECT to_char(date_trunc('month', created_at AT TIME ZONE 'Asia/Seoul'), 'YYYY-MM') AS "월",
       count(*)                                                                       AS "가입"
FROM auth.users GROUP BY 1 ORDER BY 1;

\echo ''
\echo '--- 최근 로그인 분포 (auth.users.last_sign_in_at) ---'
SELECT
  count(*) FILTER (WHERE last_sign_in_at >= now() - interval '7 days')   AS "최근7일 로그인",
  count(*) FILTER (WHERE last_sign_in_at >= now() - interval '30 days')  AS "최근30일",
  count(*) FILTER (WHERE last_sign_in_at >= now() - interval '90 days')  AS "최근90일",
  count(*) FILTER (WHERE last_sign_in_at IS NULL)                        AS "로그인이력 없음",
  max(last_sign_in_at AT TIME ZONE 'Asia/Seoul')                         AS "마지막 로그인(KST)"
FROM auth.users;

\echo ''
\echo '--- 실제로 뭔가 한 회원 (판매계정 등록 이력 기준) ---'
SELECT count(DISTINCT "userId") AS "판매계정 올려본 회원"
FROM "Listing";

\echo ''
\echo '════════════════════════════════════════════════════════════'
\echo ' ③ 판매계정 — 새 글이 꾸준히 올라오나'
\echo '════════════════════════════════════════════════════════════'
\echo '--- 월별 등록 ---'
SELECT to_char(date_trunc('month', "createdAt" AT TIME ZONE 'Asia/Seoul'), 'YYYY-MM') AS "월",
       count(*)                                                                        AS "등록",
       count(DISTINCT "userId")                                                        AS "등록한 사람"
FROM "Listing" GROUP BY 1 ORDER BY 1;

\echo ''
\echo '--- 최근 12주 주별 등록 ---'
SELECT to_char(date_trunc('week', "createdAt" AT TIME ZONE 'Asia/Seoul'), 'MM-DD')     AS "주 시작",
       count(*)                                                                        AS "등록",
       count(DISTINCT "userId")                                                        AS "등록한 사람"
FROM "Listing"
WHERE "createdAt" >= now() - interval '12 weeks'
GROUP BY 1 ORDER BY 1;

\echo ''
\echo '--- 마지막 등록이 언제인가 / 상태 분포 ---'
SELECT status AS "상태", count(*) AS "건수",
       max("createdAt" AT TIME ZONE 'Asia/Seoul') AS "가장 최근 등록(KST)"
FROM "Listing" GROUP BY 1 ORDER BY 2 DESC;

\echo ''
\echo '--- 판매자별 등록 수 상위 10 ---'
SELECT u.nickname AS "상점", u.username AS "아이디", count(l.id) AS "등록",
       max(l."createdAt" AT TIME ZONE 'Asia/Seoul') AS "마지막 등록"
FROM "Listing" l JOIN "User" u ON u.id = l."userId"
GROUP BY 1,2 ORDER BY 3 DESC LIMIT 10;

\echo ''
\echo '════════════════════════════════════════════════════════════'
\echo ' ④ 거래 — 실제로 사고팔린 적이 있나'
\echo '════════════════════════════════════════════════════════════'
SELECT status AS "거래상태", count(*) AS "건수",
       min("createdAt" AT TIME ZONE 'Asia/Seoul') AS "처음",
       max("createdAt" AT TIME ZONE 'Asia/Seoul') AS "마지막"
FROM "Trade" GROUP BY 1 ORDER BY 2 DESC;

\echo ''
\echo '--- 월별 거래 발생 ---'
SELECT to_char(date_trunc('month', "createdAt" AT TIME ZONE 'Asia/Seoul'), 'YYYY-MM') AS "월",
       count(*)                                              AS "구매신청",
       count(*) FILTER (WHERE status = 'completed')          AS "완료"
FROM "Trade" GROUP BY 1 ORDER BY 1;

\echo ''
\echo '════════════════════════════════════════════════════════════'
\echo ' ⑤ 조회수 — 사람이 오고는 있나'
\echo '════════════════════════════════════════════════════════════'
\echo '   ※ 매물 상세 조회만 기록된다. 도감·거래소 페이지뷰는 DB에 없음(GA4에만 있음)'
SELECT to_char(date_trunc('month', "viewedAt" AT TIME ZONE 'Asia/Seoul'), 'YYYY-MM') AS "월",
       count(*)                                              AS "매물조회",
       count(DISTINCT "listingId")                           AS "조회된 매물수"
FROM "ListingView" GROUP BY 1 ORDER BY 1;

\echo ''
\echo '--- 최근 추이 ---'
SELECT
  count(*) FILTER (WHERE "viewedAt" >= now() - interval '7 days')   AS "최근7일",
  count(*) FILTER (WHERE "viewedAt" >= now() - interval '30 days')  AS "최근30일",
  count(*) FILTER (WHERE "viewedAt" >= now() - interval '90 days')  AS "최근90일",
  max("viewedAt" AT TIME ZONE 'Asia/Seoul')                         AS "마지막 조회(KST)"
FROM "ListingView";

\echo ''
\echo '--- 게임별 최근 30일 조회 상위 10 ---'
SELECT g.slug AS "게임", count(*) AS "최근30일 조회"
FROM "ListingView" v
JOIN "Listing" l ON l.id = v."listingId"
JOIN "Game" g    ON g.id = l."gameId"
WHERE v."viewedAt" >= now() - interval '30 days'
GROUP BY 1 ORDER BY 2 DESC LIMIT 10;

\echo ''
\echo '════════════════════════════════════════════════════════════'
\echo ' ⑥ 데이터 용량 — Supabase 요금제 판단용'
\echo '════════════════════════════════════════════════════════════'
SELECT pg_size_pretty(pg_database_size(current_database())) AS "DB 총 용량";

\echo ''
\echo '--- 테이블별 용량 상위 12 ---'
SELECT c.relname AS "테이블",
       pg_size_pretty(pg_total_relation_size(c.oid)) AS "용량",
       s.n_live_tup AS "행수"
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid
WHERE n.nspname = 'public' AND c.relkind = 'r'
ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 12;

\echo ''
\echo '════════════════════════════════════════════════════════════'
\echo ' ⑦ 최근 30일 요약 — 판단의 핵심'
\echo '════════════════════════════════════════════════════════════'
SELECT
  (SELECT count(*) FROM auth.users WHERE created_at >= now() - interval '30 days')        AS "신규가입",
  (SELECT count(*) FROM auth.users WHERE last_sign_in_at >= now() - interval '30 days')   AS "로그인한 회원",
  (SELECT count(*) FROM "Listing" WHERE "createdAt" >= now() - interval '30 days')        AS "새 판매계정",
  (SELECT count(*) FROM "Trade" WHERE "createdAt" >= now() - interval '30 days')          AS "구매신청",
  (SELECT count(*) FROM "Trade"
     WHERE status='completed' AND "createdAt" >= now() - interval '30 days')              AS "거래완료",
  (SELECT count(*) FROM "ListingView" WHERE "viewedAt" >= now() - interval '30 days')     AS "매물조회";

\echo ''
\echo '════════════════════════════════════════════════════════════'
\echo ' ⑧ 알림 수정(9/11) 전후 비교 — 거래가 더 닫히나'
\echo '════════════════════════════════════════════════════════════'
SELECT CASE WHEN "createdAt" < '2026-09-11' THEN '수정 전 (~9/10)' ELSE '수정 후 (9/11~)' END AS "구간",
       count(*)                                        AS "구매신청",
       count(*) FILTER (WHERE status='completed')      AS "완료",
       count(*) FILTER (WHERE status='cancelled')      AS "취소",
       count(*) FILTER (WHERE status NOT IN ('completed','cancelled')) AS "진행중",
       round(100.0 * count(*) FILTER (WHERE status='cancelled') / NULLIF(count(*),0)) AS "취소율%"
FROM "Trade" GROUP BY 1 ORDER BY 1;

\echo ''
\echo '--- 주별 매물 조회 (최근 10주) ---'
SELECT to_char(date_trunc('week', "viewedAt" AT TIME ZONE 'Asia/Seoul'), 'MM-DD') AS "주 시작",
       count(*) AS "조회", count(DISTINCT "listingId") AS "매물수"
FROM "ListingView" WHERE "viewedAt" >= now() - interval '10 weeks'
GROUP BY 1 ORDER BY 1;

\echo ''
\echo '════════════════════════════════════════════════════════════'
\echo ' ⑨ 방치 모드(11/2~) 이후 — 자동 완료가 실제로 돌고 있나'
\echo '════════════════════════════════════════════════════════════'
SELECT count(*)                                                             AS "11/2 이후 구매신청",
       count(*) FILTER (WHERE status='completed' AND "autoCompletedAt" IS NOT NULL) AS "자동완료",
       count(*) FILTER (WHERE status='completed' AND "autoCompletedAt" IS NULL)     AS "직접완료",
       count(*) FILTER (WHERE status='cancelled')                           AS "취소",
       count(*) FILTER (WHERE status NOT IN ('completed','cancelled'))      AS "진행중"
FROM "Trade" WHERE "createdAt" >= '2026-11-02';

SELECT count(*) FILTER (WHERE "autoCompletedAt" IS NOT NULL) AS "자동완료 전체(누적)",
       count(*) FILTER (WHERE status='completed')            AS "완료 전체"
FROM "Trade";

\echo ''
\echo '--- 월별 추이 (최근 6개월) : 가입 / 새 판매계정 / 구매신청 / 조회 ---'
WITH m AS (SELECT generate_series(date_trunc('month', now()) - interval '5 months', date_trunc('month', now()), interval '1 month') AS mon)
SELECT to_char(m.mon, 'YYYY-MM') AS "월",
  (SELECT count(*) FROM auth.users u WHERE date_trunc('month', u.created_at) = m.mon)        AS "가입",
  (SELECT count(*) FROM "Listing" l WHERE date_trunc('month', l."createdAt") = m.mon)        AS "새 판매계정",
  (SELECT count(DISTINCT l."userId") FROM "Listing" l WHERE date_trunc('month', l."createdAt") = m.mon) AS "글쓴 판매자",
  (SELECT count(*) FROM "Trade" t WHERE date_trunc('month', t."createdAt") = m.mon)          AS "구매신청",
  (SELECT count(*) FROM "ListingView" v WHERE date_trunc('month', v."viewedAt") = m.mon)     AS "매물조회"
FROM m ORDER BY 1;

\echo ''
\echo '--- 자동 동기화 최근 30일: 게임별 추가/에러 ---'
SELECT game, sum(added) AS "추가", count(*) FILTER (WHERE error IS NOT NULL) AS "에러일수", count(*) AS "실행"
FROM "ImportLog" WHERE "ranAt" >= now() - interval '30 days' GROUP BY game ORDER BY game;

-- 게임공략(도감) 사용량 점검 — 재사용용 리포트 쿼리
-- 실행: ops/sql/run.sql 에 복사해 [sql] 태그로 커밋, 또는 Supabase SQL Editor 에 붙여넣기
--
-- ⚠ 공략/도감 페이지의 "조회수" 는 이 DB 에 쌓이지 않는다 (GA4 에만 있음).
--   DB 로 알 수 있는 것: ① 공략 콘텐츠 규모 ② 공략→거래 연결 여지 ③ 비교기준(거래소 실제 조회수)

\echo '════════ ① 공략 콘텐츠 규모 — 게임별 도감/상세 페이지 수 ════════'
-- 상세페이지 = slug 가 있어야 /game/{slug}/characters/{slug}/ 이 열린다 (sitemap 에도 이만큼 나감)
SELECT g.slug AS 게임,
       g."nameKo" AS 이름,
       count(*) FILTER (WHERE c.kind='character' AND c."isActive")                          AS 캐릭터,
       count(*) FILTER (WHERE c.kind='character' AND c."isActive" AND c.slug IS NOT NULL)   AS 상세페이지,
       count(*) FILTER (WHERE c.kind='character' AND c."isActive" AND c."imageUrl" IS NULL) AS 이미지없음,
       CASE WHEN count(*) FILTER (WHERE c.kind='character' AND c."isActive" AND c.slug IS NOT NULL) > 0
            THEN '도감 있음' ELSE '도감 없음' END AS 상태
FROM "Game" g
LEFT JOIN "Character" c ON c."gameId" = g.id
WHERE g."isActive"
GROUP BY g.slug, g."nameKo", g."sortOrder"
ORDER BY 상세페이지 DESC, g.slug;

\echo ''
\echo '════════ ② 공략 → 거래 연결도 — 도감에서 "보유 계정 N개" 가 뜨는 비율 ════════'
-- 캐릭터 상세 페이지는 그 캐릭터를 가진 판매중 매물 수를 보여준다.
-- 이 값이 0 이면 상세 페이지가 "첫 판매자 되기" 만 노출된다 = 거래로 이어질 여지 없음.
WITH ch AS (
  SELECT c.id, c."gameId", c.slug
  FROM "Character" c
  WHERE c.kind='character' AND c."isActive" AND c.slug IS NOT NULL
), lc AS (
  SELECT lc."characterId", count(DISTINCT l.id) AS n
  FROM "ListingCharacter" lc
  JOIN "Listing" l ON l.id = lc."listingId" AND l.status IN ('active','trading')
  GROUP BY lc."characterId"
)
SELECT g.slug AS 게임,
       count(*)                                   AS 상세페이지,
       count(*) FILTER (WHERE coalesce(lc.n,0) > 0) AS "매물있는 캐릭터",
       round(100.0 * count(*) FILTER (WHERE coalesce(lc.n,0) > 0) / nullif(count(*),0), 1) AS "연결률(%)",
       coalesce(sum(lc.n),0)                      AS "총 연결 매물수"
FROM ch
JOIN "Game" g ON g.id = ch."gameId"
LEFT JOIN lc ON lc."characterId" = ch.id
GROUP BY g.slug
ORDER BY "연결률(%)" DESC NULLS LAST, 상세페이지 DESC;

\echo ''
\echo '════════ ③ 실제로 측정되는 사용량 — 거래소 매물 조회 (ListingView) ════════'
\echo '   (공략 페이지에는 이런 기록이 없다. 비교 기준으로만 본다)'
SELECT g.slug AS 게임,
       count(*)                                                              AS "총 조회",
       count(*) FILTER (WHERE v."viewedAt" >= now() - interval '7 days')     AS "최근7일",
       count(*) FILTER (WHERE v."viewedAt" >= now() - interval '30 days')    AS "최근30일",
       max(v."viewedAt")                                                     AS "마지막 조회"
FROM "ListingView" v
JOIN "Listing" l ON l.id = v."listingId"
JOIN "Game" g    ON g.id = l."gameId"
GROUP BY g.slug
ORDER BY "최근30일" DESC, "총 조회" DESC;

\echo ''
\echo '════════ ④ 전체 요약 ════════'
SELECT
  (SELECT count(*) FROM "Character" WHERE kind='character' AND "isActive" AND slug IS NOT NULL) AS "도감 상세페이지 총합",
  (SELECT count(DISTINCT g.id) FROM "Game" g JOIN "Character" c ON c."gameId"=g.id
    WHERE g."isActive" AND c.kind='character' AND c."isActive" AND c.slug IS NOT NULL)          AS "도감 있는 게임",
  (SELECT count(*) FROM "Game" WHERE "isActive")                                                AS "활성 게임",
  (SELECT count(*) FROM "ListingView")                                                          AS "매물조회 기록 총합",
  (SELECT count(*) FROM "ListingView" WHERE "viewedAt" >= now() - interval '30 days')           AS "최근30일 매물조회";

\echo ''
\echo '════════ ⑩ 추가: 실제 방문자 수(매물 상세 기준, 고유 IP) ════════'
SELECT to_char(date_trunc('week', "viewedAt" AT TIME ZONE 'Asia/Seoul'), 'MM-DD') AS "주 시작",
       count(*) AS "조회", count(DISTINCT ip_hash) AS "고유 방문자", count(DISTINCT "userId") AS "로그인 회원"
FROM "ListingView" WHERE "viewedAt" >= now() - interval '10 weeks' GROUP BY 1 ORDER BY 1;

SELECT count(DISTINCT ip_hash) AS "최근30일 고유 방문자(매물상세)",
       count(DISTINCT ip_hash) FILTER (WHERE "viewedAt" >= now() - interval '7 days') AS "최근7일"
FROM "ListingView" WHERE "viewedAt" >= now() - interval '30 days';

\echo ''
\echo '════════ ⑪ 추가: 판매중 매물이 얼마나 오래됐나 ════════'
SELECT count(*) FILTER (WHERE "createdAt" >= now() - interval '30 days')  AS "30일 이내",
       count(*) FILTER (WHERE "createdAt" <  now() - interval '30 days' AND "createdAt" >= now() - interval '90 days') AS "30~90일",
       count(*) FILTER (WHERE "createdAt" <  now() - interval '90 days')  AS "90일 넘음",
       count(*) AS "판매중 전체"
FROM "Listing" WHERE status = 'active';

\echo ''
\echo '════════ ⑫ 추가: 에픽세븐 도구(내 영웅) 로그인 사용자 ════════'
SELECT count(DISTINCT user_id) AS "사용자", count(*) AS "저장된 영웅" FROM "UserHero";

\echo ''
\echo '════════ ⑬ 추가: 회원이 가입 후 한 일 ════════'
SELECT (SELECT count(*) FROM "User") AS "회원",
       (SELECT count(DISTINCT "userId") FROM "Listing") AS "판매글 쓴 회원",
       (SELECT count(DISTINCT "buyerId") FROM "Trade") AS "구매신청한 회원",
       (SELECT count(DISTINCT user_id) FROM "UserHero") AS "에픽 도구 쓴 회원";

\echo ''
\echo '════════ ⑭ 추가: 캐릭터 추가 요청 ════════'
SELECT count(*) AS "요청", max("createdAt") AS "마지막" FROM "CharacterRequest";
