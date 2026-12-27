import { prisma } from '../src/accounts';

/**
 * Fait de ce compte un veteran : tous ses defis sont deja franchis, donc plus
 * aucune prime ne vient s'ajouter a l'or d'une extraction. Pour les tests qui
 * mesurent le CREDIT de la cagnotte au nombre pres.
 */
export async function rendreVeteran(accountId: string): Promise<void> {
  const haut = 1_000_000;
  const data = {
    extractions: haut,
    bestTicks: haut,
    bestKills: haut,
    bestBosses: haut,
    bestGold: BigInt(haut),
    bestPairs: haut,
    bestShared: haut,
    bestStays: haut,
    bestTeam: haut,
    classes: 0xff,
  };
  await prisma.accountStats.upsert({
    where: { accountId },
    create: { accountId, ...data },
    update: data,
  });
}
