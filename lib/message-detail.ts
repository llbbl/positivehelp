import client from "@/lib/db";

export interface Message {
	id: number;
	text: string;
	date: string;
	url: string;
	authors: Array<{ id: number; name: string }>;
}

interface MessageDetail extends Message {
	navigation: { prevSlug: string | null; nextSlug: string | null };
}

export async function getMessageDetail(
	slug: string,
): Promise<MessageDetail | null> {
	const { rows } = await client.execute({
		sql: `
			SELECT m.id, m.msg AS text, m.date, m.slug AS url,
				(SELECT slug FROM messages WHERE id < m.id ORDER BY id DESC LIMIT 1) AS prevSlug,
				(SELECT slug FROM messages WHERE id > m.id ORDER BY id ASC LIMIT 1) AS nextSlug,
				(SELECT json_group_array(json_object('id', id, 'name', name))
				 FROM (
					SELECT a.id, a.name
					FROM message_authors ma JOIN authors a ON a.id = ma.authorId
					WHERE ma.messageId = m.id
					ORDER BY ma.authorId
				 )) AS authors
			FROM messages m
			WHERE m.slug = ?
		`,
		args: [slug],
	});
	const row = rows[0];
	if (!row) return null;

	return {
		id: row.id as number,
		text: row.text as string,
		date: row.date as string,
		url: row.url as string,
		authors: JSON.parse(row.authors as string),
		navigation: {
			prevSlug: row.prevSlug as string | null,
			nextSlug: row.nextSlug as string | null,
		},
	};
}
