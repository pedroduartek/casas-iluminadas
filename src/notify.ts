// Emails to the admin, through Cloudflare's send_email binding (free to a verified address).
import type { Env } from './env';
import { photoBudget } from './budget';
import { nowSeconds } from './util';

const FROM = { name: 'Casas Iluminadas', email: 'avisos@casasiluminadas.com' };
const SITE = 'https://casasiluminadas.com';
/** Owner requests emailed at once in 24 hours; past it they wait for the daily summary. */
export const MAX_OWNER_EMAILS_PER_DAY = 20;

/** Sends to the first admin email. Without the binding (tests, local) it does nothing. */
export async function emailAdmin(env: Env, subject: string, text: string): Promise<void> {
  const to = (env.ADMIN_EMAILS ?? '').split(',')[0]?.trim();
  if (!env.EMAIL || !to) return;
  await env.EMAIL.send({ from: FROM, to, subject, text });
}

/** An owner asked for a removal: told at once, once per item until it is reviewed. */
export async function emailOwnerRequest(env: Env, type: string, targetId: string, houseId: string, details: string): Promise<void> {
  try {
    const row = await env.DB.prepare(
      `SELECT (SELECT COUNT(*) FROM reports WHERE target_type = ?1 AND target_id = ?2 AND reason = 'other' AND reviewed = 0) AS same,
              (SELECT COUNT(*) FROM reports WHERE reason = 'other' AND created_at > ?3) AS today,
              (SELECT title FROM houses WHERE id = ?4) AS title`,
    )
      .bind(type, targetId, nowSeconds() - 86400, houseId)
      .first<{ same: number; today: number; title: string }>();
    if (!row || row.same > 1 || row.today > MAX_OWNER_EMAILS_PER_DAY) return;
    const what = { house: 'a casa', photo: 'uma foto da casa', comment: 'um comentário na casa' }[type] ?? 'a casa';
    await emailAdmin(
      env,
      `Pedido de remoção: ${row.title}`,
      [
        `Alguém denunciou ${what} "${row.title}" com o motivo "Sou o dono e quero que seja removida / outro motivo".`,
        details ? `\nO que escreveu:\n${details}` : '\nNão escreveu mais nada.',
        `\nVer a casa: ${SITE}/casa/${houseId}`,
        `Decidir: ${SITE}/admin (Denúncias)`,
      ].join('\n'),
    );
  } catch (err) {
    console.error('owner request email failed', err);
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What waits for the admin, one line each; empty when there is nothing to do. */
export async function pendingLines(env: Env): Promise<string[]> {
  const waiting = (filter: string) =>
    ['houses', 'photos', 'comments'].map((t) => `(SELECT COUNT(*) FROM ${t} WHERE status = 'hidden' AND pending = 1 AND ${filter})`).join(' + ');
  const reported = (type: string, table: string) =>
    `(SELECT COUNT(DISTINCT r.target_id) FROM reports r JOIN ${table} t ON t.id = r.target_id
       WHERE r.target_type = '${type}' AND r.reviewed = 0 AND t.status != 'deleted')`;
  const row = await env.DB.prepare(
    `SELECT ${reported('house', 'houses')} + ${reported('photo', 'photos')} + ${reported('comment', 'comments')} AS reported,
            ${waiting('release_at IS NULL')} AS waiting,
            ${waiting('release_at IS NOT NULL')} AS releasing,
            (SELECT COUNT(DISTINCT house_id) FROM ratings WHERE held = 1) AS ratings`,
  ).first<{ reported: number; waiting: number; releasing: number; ratings: number }>();
  const lines: string[] = [];
  if (row?.reported) lines.push(`${count(row.reported, 'item denunciado', 'itens denunciados')} por rever (Denúncias)`);
  if (row?.waiting) lines.push(`${count(row.waiting, 'item', 'itens')} à espera da tua aprovação (Denúncias, Por aprovar)`);
  if (row?.releasing) lines.push(`${count(row.releasing, 'item retido', 'itens retidos')} por excesso de publicações: sem decisão tua, publica-se sozinho ao fim de 24 horas`);
  if (row?.ratings) lines.push(`${count(row.ratings, 'casa', 'casas')} com avaliações retidas: sem decisão tua, passam a contar ao fim de 24 horas ou no fecho do concurso`);
  const budget = await photoBudget(env);
  if (budget.bytes >= budget.bytesLimit * 0.9) lines.push('O espaço grátis das fotos está quase cheio: ao chegar ao limite, o site deixa de aceitar fotos');
  return lines;
}

/** The daily summary, sent only when something waits for the admin. */
export async function emailPending(env: Env): Promise<void> {
  const lines = await pendingLines(env);
  if (lines.length === 0) return;
  await emailAdmin(env, 'Há decisões à tua espera', `${lines.map((l) => `- ${l}`).join('\n')}\n\nDecidir: ${SITE}/admin`);
}
