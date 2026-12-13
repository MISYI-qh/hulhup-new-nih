/** JSON untuk <script type="application/ld+json">: karakter < dan pemisah baris di-escape supaya teks pengguna tidak bisa menutup tag script. */
export const ldJson = (x: unknown) => JSON.stringify(x).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
