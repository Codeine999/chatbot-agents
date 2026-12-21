import type { PrismaService } from '../../prisma/prisma.service';

type AdminNameSource = {
  firstname: string;
  lastname: string;
  username: string;
};

/** "firstname lastname", or the username when both are blank. */
export function adminDisplayName(admin: AdminNameSource): string {
  const fullName = `${admin.firstname}`.trim();
  return fullName || admin.username;
}

/**
 * Display names of the admins who sent these messages, for chat history.
 * One query per page; an id with no admin row (deleted) is simply absent.
 */
export async function loadAdminNames(
  prisma: Pick<PrismaService, 'adminMember'>,
  messages: ReadonlyArray<{ sentByAdminId: string | null }>,
): Promise<Map<string, string>> {
  const ids = [
    ...new Set(
      messages
        .map((message) => message.sentByAdminId)
        .filter((id): id is string => id !== null),
    ),
  ];
  if (ids.length === 0) return new Map();

  const admins = await prisma.adminMember.findMany({
    where: { id: { in: ids } },
    select: { id: true, firstname: true, lastname: true, username: true },
  });
  return new Map(admins.map((admin) => [admin.id, adminDisplayName(admin)]));
}

/** Adds `sentByAdminName` next to the stored `sentByAdminId`. */
export async function withAdminNames<
  T extends { sentByAdminId: string | null },
>(
  prisma: Pick<PrismaService, 'adminMember'>,
  messages: T[],
): Promise<Array<T & { sentByAdminName: string | null }>> {
  const names = await loadAdminNames(prisma, messages);
  return messages.map((message) => ({
    ...message,
    sentByAdminName: message.sentByAdminId
      ? (names.get(message.sentByAdminId) ?? null)
      : null,
  }));
}
