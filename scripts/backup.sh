#!/usr/bin/env bash
# Sets up the daily backup in drift (decision 0018, issue 21): Firestore's own scheduled backups
# with 30 days' retention, point-in-time recovery, and delete protection of the database. Run once
# in Cloud Shell by someone who owns the project:
#   bash scripts/backup.sh drift
# Safe to run again: an existing schedule is left as it is.
#   bash scripts/backup.sh prova
# restores the newest backup to a database of its own in drift (decision 0028), counts the
# documents per collection in both, and deletes the restored database again. It only ever deletes a
# database whose name starts with $prefix, and refuses to start while the app's own database lacks
# delete protection. A new database has no security rules, so no client can read it.
set -euo pipefail
project=device-streaming-5b35f7b8
db='(default)'
prefix=aterstallning-prov-

# The collections in src/data/export.ts; the count includes every user's documents.
collections=(employers customers assignments codes receivers absenceTypes freeDays entries pauses breaks sickLeaves reports changeLog devices state)

# Prints nothing when Google does not answer with a number, so that a failed call is never a zero.
count() { # project database collection
  curl -s -X POST -H "Authorization: Bearer $(gcloud auth print-access-token)" \
    -H 'content-type: application/json' \
    "https://firestore.googleapis.com/v1/projects/$1/databases/$2/documents:runAggregationQuery" \
    -d "{\"structuredAggregationQuery\":{\"structuredQuery\":{\"from\":[{\"collectionId\":\"$3\",\"allDescendants\":true}]},\"aggregations\":[{\"alias\":\"n\",\"count\":{}}]}}" |
    grep -o '"integerValue": *"[0-9]*"' | grep -o '[0-9]*' || true
}

delete_restored() { # database
  case "$1" in
    "$prefix"?*) ;;
    *)
      echo "Vägrar radera $1: bara databaser som börjar på $prefix raderas." >&2
      exit 1
      ;;
  esac
  gcloud firestore databases delete --database="$1" --project="$project" --quiet
}

case "${1:-}" in
  prova) ;;
  drift)
    if gcloud firestore backups schedules list --database="$db" --project="$project" \
      --format='value(recurrence)' | grep -q .; then
      echo "Det finns redan ett backupschema:"
    else
      gcloud firestore backups schedules create --database="$db" --recurrence=daily \
        --retention=30d --project="$project"
    fi
    gcloud firestore backups schedules list --database="$db" --project="$project"
    gcloud firestore databases update --database="$db" --enable-pitr --delete-protection \
      --project="$project"
    exit 0
    ;;
  *)
    echo "Ange drift eller prova." >&2
    exit 1
    ;;
esac

protection=$(gcloud firestore databases describe --database="$db" --project="$project" \
  --format='value(deleteProtectionState)')
if [ "$protection" != DELETE_PROTECTION_ENABLED ]; then
  echo "Databasen $db saknar raderingsskydd. Kör först: bash scripts/backup.sh drift" >&2
  exit 1
fi
restored=$prefix$(date -u +%Y%m%d%H%M%S)
# Only the app's own database has a schedule, so every backup is of it.
backup=$(gcloud firestore backups list --location=europe-west1 --project="$project" \
  --format='value(name)' --sort-by=~snapshotTime --limit=1)
[ -n "$backup" ] || { echo "Ingen backup än." >&2; exit 1; }
echo "Återställer $backup till $restored …"
op=$(gcloud firestore databases restore --source-backup="$backup" \
  --destination-database="$restored" --project="$project" --format='value(name)')
# The restore runs on after the command; wait until its own operation is done (at most 20
# minutes). Counting or deleting before that fails: the database answers FAILED_PRECONDITION.
done_=''
for _ in $(seq 120); do
  done_=$(gcloud firestore operations describe "$op" --format='value(done)' 2>/dev/null || true)
  [ "$done_" = True ] && break
  sleep 10
done
if [ "$done_" != True ]; then
  echo "Återställningen är inte klar efter 20 minuter; $restored finns kvar med riktig data." >&2
  echo "Radera den när den är klar: gcloud firestore databases delete --database=$restored --project=$project" >&2
  exit 1
fi
ok=true
failed=false
for c in "${collections[@]}"; do
  a=$(count "$project" "$db" "$c")
  b=$(count "$project" "$restored" "$c")
  echo "$c: databasen ${a:-?}, återställd ${b:-?}"
  if [ -z "$a" ] || [ -z "$b" ]; then failed=true; fi
  [ "$a" = "$b" ] || ok=false
done
delete_restored "$restored"
if $failed; then
  echo "Provet är inte godkänt: allt gick inte att räkna." >&2
  exit 1
fi
# Documents written since the backup make the live count higher; that is not a fault.
$ok && echo "Antalen stämmer." || echo "Antalen skiljer sig; kontrollera om något skrivits sedan backupen."
