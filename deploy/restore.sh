#!/usr/bin/env bash
# 备份恢复脚本（评审 P1-6 配套）
#
# 用途：按《备份恢复演练》步骤从 deploy/backup 目录的 mysqldump 产物恢复数据库。
# 用法：
#   ./deploy/restore.sh /backup/equiphare-20261215-020000.sql.gz            # 恢复到默认库
#   TARGET_DB=equiphare_drill ./deploy/restore.sh <file>                    # 恢复到演练库
#
# 前置：在 compose 目录下执行，或显式传入容器名（MYSQL_CONTAINER，默认 equiphare-mysql）。
set -euo pipefail

FILE="${1:-}"
if [[ -z "${FILE}" ]]; then
  echo "用法：$0 <备份文件 .sql.gz>" >&2
  exit 2
fi

MYSQL_CONTAINER="${MYSQL_CONTAINER:-equiphare-mysql}"
MYSQL_ROOT_PASSWORD="${MYSQL_ROOT_PASSWORD:?请先 export MYSQL_ROOT_PASSWORD}"
TARGET_DB="${TARGET_DB:-equiphare}"

echo "[restore] 校验备份完整性…"
docker exec -i "${MYSQL_CONTAINER}" bash -c "test -f '${FILE}'" || {
  echo "[restore] 容器内不存在 ${FILE}；请先用 docker cp 传入或确认路径为容器内路径" >&2
  exit 3
}
docker exec -i "${MYSQL_CONTAINER}" bash -c "gzip -t '${FILE}'"
docker exec -i "${MYSQL_CONTAINER}" bash -c "test -f '${FILE}.sha256' && sha256sum -c '${FILE}.sha256'" || echo "[restore] 未找到校验文件，跳过 sha256 校验"

echo "[restore] 目标库：${TARGET_DB}；确认后将覆盖同名库（演练请务必使用独立库名）"
read -r -p "输入 yes 继续：" CONFIRM
[[ "${CONFIRM}" == "yes" ]] || { echo "[restore] 已取消"; exit 1; }

echo "[restore] 重建目标库…"
docker exec -i "${MYSQL_CONTAINER}" mysql -uroot -p"${MYSQL_ROOT_PASSWORD}" -e \
  "CREATE DATABASE IF NOT EXISTS \`${TARGET_DB}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci;"

echo "[restore] 导入数据…"
docker exec -i "${MYSQL_CONTAINER}" bash -c "gzip -dc '${FILE}' | mysql -uroot -p'${MYSQL_ROOT_PASSWORD}' '${TARGET_DB}'"

echo "[restore] 恢复后对账（关键表行数）…"
for TABLE in so_order eq_equipment sys_file sys_audit_log biz_settlement; do
  COUNT=$(docker exec -i "${MYSQL_CONTAINER}" mysql -uroot -p"${MYSQL_ROOT_PASSWORD}" -N -B -e \
    "SELECT COUNT(*) FROM \`${TARGET_DB}\`.\`${TABLE}\`;" 2>/dev/null || echo "N/A")
  echo "  ${TABLE}: ${COUNT}"
done

echo "[restore] 完成。请核对：表数量、关键表行数、最新审计时间，并在演练记录中签字。"
echo "[restore] RTO 记录建议：从确认恢复到对账完成的墙钟时间；RPO 以备份点与故障时点的间隔为准。"
