// SIGNA: coloca o item "Direct e Messenger" no menu lateral do RastrackDash, apontando
// para o serviço de Direct/Messenger (mesmo login, pelo cookie de .rastrack.signamarketing.com.br).
// Roda no build do Dockerfile.web, como o tema azul. Não muda o código-fonte versionado.
// Se uma versão nova do RastrackDash mudar o app-shell.tsx, o build segue e só avisa no log.
const fs = require('fs');

const file = 'apps/web/src/components/app-shell.tsx';
const url = (process.env.DM_URL || 'https://dm.rastrack.signamarketing.com.br').replace(/\/$/, '');
const raw = fs.readFileSync(file, 'utf8');
const eol = raw.includes('\r\n') ? '\r\n' : '\n'; // no Windows o checkout pode vir com CRLF
let src = raw.replace(/\r\n/g, '\n');

// 1) O grupo "Operação" do RastrackDash é só WhatsApp: deixa isso escrito no menu.
const opAnchor = 'label: "Operação",\n    ids: ["overview"';
if (src.includes(opAnchor)) {
  src = src.replace(opAnchor, 'label: "WhatsApp",\n    ids: ["overview"');
  console.log('[SIGNA] grupo Operação renomeado para WhatsApp');
} else if (!src.includes('label: "WhatsApp",')) {
  console.warn('[SIGNA] AVISO: grupo Operação NAO renomeado (app-shell.tsx mudou nesta versao).');
}
const save = () => fs.writeFileSync(file, eol === '\n' ? src : src.replace(/\n/g, eol));

// 2) Item Direct e Messenger.
if (src.includes('data-signa-dm')) {
  save();
  console.log('[SIGNA] menu Direct e Messenger já estava aplicado');
  process.exit(0);
}

const anchor = '          ))}\n        </div>\n\n        {workspace?.platformRole ? (';
if (!src.includes(anchor)) {
  console.warn('[SIGNA] AVISO: menu Direct e Messenger NAO aplicado (app-shell.tsx mudou nesta versao). Revisar signa/patch-dm-menu.cjs.');
  save();
  process.exit(0);
}

const block = `          ))}
          <nav className="sidebar-nav" aria-label="Direct e Messenger" data-signa-dm="1">
            <p className="nav-label">Direct e Messenger</p>
            <a href="${url}/" title="Leads de Direct" onClick={closeMobileMenu}>
              <span className="nav-icon" aria-hidden="true">
                <svg xmlns="http://www.w3.org/2000/svg" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
                </svg>
              </span>
              <span className="nav-text">Leads de Direct</span>
            </a>
          </nav>
        </div>

        {workspace?.platformRole ? (`;

src = src.replace(anchor, block);
save();
console.log(`[SIGNA] menu Direct e Messenger aplicado -> ${url}`);
