# Firestore -> MongoDB Atlas (free M0) migration — status 2026-11-25 17:10 Israel
Code ready (not deployed): src/server/mongoIo.ts; worker switches backend when LZ_MONGODB_URI is set
(firestoreWorker.ts, firestoreCodec.resolveStorageMode). Same in-memory + async diff flush; records gzip'd.
Tested locally (mongodb-memory-server): boot seed, register, restart -> users/sessions survive, admin2/users, profile update.
Pre-change copy: /workspace/lokizenith-aistudio.bak-predb-1656
Import: scripts/import-to-mongo.sh <dump.json> (needs /workspace/.secrets/mongodb.uri)
Deploy env: LZ_MONGODB_URI (+ optional LZ_MONGODB_DB=lokizenith); use --max-instances 1 (no cross-instance sync).
