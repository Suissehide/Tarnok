-- CreateTable
CREATE TABLE "AccountStats" (
    "accountId" TEXT NOT NULL,
    "runs" INTEGER NOT NULL DEFAULT 0,
    "extractions" INTEGER NOT NULL DEFAULT 0,
    "kills" INTEGER NOT NULL DEFAULT 0,
    "bestTicks" INTEGER NOT NULL DEFAULT 0,
    "bestLevel" INTEGER NOT NULL DEFAULT 0,
    "bestKills" INTEGER NOT NULL DEFAULT 0,
    "bestBosses" INTEGER NOT NULL DEFAULT 0,
    "bestGold" BIGINT NOT NULL DEFAULT 0,
    "bestPairs" INTEGER NOT NULL DEFAULT 0,
    "bestShared" INTEGER NOT NULL DEFAULT 0,
    "bestStays" INTEGER NOT NULL DEFAULT 0,
    "bestTeam" INTEGER NOT NULL DEFAULT 0,
    "classes" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "AccountStats_pkey" PRIMARY KEY ("accountId")
);

-- AddForeignKey
ALTER TABLE "AccountStats" ADD CONSTRAINT "AccountStats_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

