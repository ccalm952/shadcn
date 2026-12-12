-- 已挂 feeItemId 的计划行 / 收费明细，名称与目录不一致时按目录回填
UPDATE "TreatmentPlanLine" AS l
SET "name" = f."name"
FROM "FeeItem" AS f
WHERE l."feeItemId" = f.id
  AND l."name" IS DISTINCT FROM f."name";

UPDATE "ChargeItem" AS c
SET "name" = f."name"
FROM "FeeItem" AS f
WHERE c."feeItemId" = f.id
  AND c."name" IS DISTINCT FROM f."name";
