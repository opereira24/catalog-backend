'use strict';

// Backup inventado, no formato 2 de dcbo/scripts/backup.js. Não tem dados reais.
const ts = (iso) => {
  const ms = Date.parse(iso);
  return { __firestoreType: 'timestamp', seconds: Math.floor(ms / 1000), nanoseconds: (ms % 1000) * 1e6 };
};

const buildBackup = () => ({
  formatVersion: 2,
  timestamp: '2026-12-01T10:00:00.000Z',
  projectId: 'projeto-de-teste',
  collections: {
    partners: [
      { id: 'partnerAAAAAAAAAAAAA1', data: { name: 'Stand Amigo', phone: '912345678', totalCars: 2, totalCommission: 1500.5, createdAt: ts('2026-01-05T09:00:00Z') } },
    ],
    clients: [
      {
        id: 'clientAAAAAAAAAAAAA1',
        data: {
          name: 'Ana Teste', email: '', phone: '0044 20 7946 0000', nif: '123456789', address: 'Rua A&#x2F;B',
          postalCode: '1000-001', notes: 'Disse &quot;ligar&quot; depois', carsPurchased: 1, city: 'Lisboa',
          createdAt: ts('2026-02-01T12:00:00Z'), updatedAt: ts('2026-02-03T12:00:00Z'),
        },
      },
    ],
    cars: [
      {
        id: 'carAAAAAAAAAAAAAAAA1',
        data: {
          marca: 'BMW', modelo: 'Série 3', ano: 2020, preco: 25000, km: 80000, cor: 'Preto', combustivel: 'Diesel',
          transmissao: 'Automática', origem: 'Nacional', descricao: 'Revis&#x2F;o feita &lt;ok&gt;', garantiaMeses: 18,
          vendido: true, reservado: false, destaque: true, precoCompra: '20000', isConsignacao: false, partnerId: null,
          dataCompra: '2026-01-10', dataVenda: ts('2026-03-15T23:30:00Z'), precoVenda: 24500,
          clienteId: 'clientAAAAAAAAAAAAA1', images: ['https://img.example/1.jpg', 'https://img.example/2.jpg'],
          imageThumbnails: ['https://img.example/1t.jpg'], createdAt: ts('2026-01-10T08:00:00Z'), legacyField: 'x',
        },
      },
      {
        id: 'carAAAAAAAAAAAAAAAA2',
        data: {
          marca: 'Fiat', modelo: '500', ano: '2018', preco: '9000', km: '60000', cor: 'Branco', combustivel: 'Gasolina',
          isConsignacao: true, partnerId: 'partnerAAAAAAAAAAAAA1', commissionValue: 750, clienteId: 'clienteQueNaoExiste1',
          images: [], createdAt: ts('2026-04-01T08:00:00Z'),
        },
      },
      { id: 'carSemPrecoAAAAAAAA3', data: { marca: 'Opel', modelo: 'Corsa', ano: 2015, km: 1000 } },
    ],
    transactions: [
      { id: 'txAAAAAAAAAAAAAAAAA1', data: { tipo: 'compra', valor: -20000, descricao: 'Compra: BMW Série 3', categoria: 'compra_veiculo', carroId: 'carAAAAAAAAAAAAAAAA1', data: '2026-01-10', createdAt: ts('2026-01-10T08:00:01Z') } },
      { id: 'txAAAAAAAAAAAAAAAAA2', data: { tipo: 'venda', valor: 24500, descricao: 'Venda: BMW Série 3', categoria: 'venda_veiculo', carroId: 'carAAAAAAAAAAAAAAAA1', clienteId: 'clientAAAAAAAAAAAAA1', data: '2026-03-15T23:30:00.000Z', createdAt: ts('2026-03-15T23:30:01Z') } },
      { id: 'txAAAAAAAAAAAAAAAAA3', data: { tipo: 'despesa', valor: -150.45, descricao: 'Lavagem', categoria: 'manutencao', data: '2026-02-01', createdAt: ts('2026-02-01T10:00:00Z') } },
      { id: 'txAAAAAAAAAAAAAAAAA4', data: { tipo: 'receita', valor: 300, descricao: 'Serviço', data: '2026-02-02', createdAt: ts('2026-02-02T10:00:00Z') } },
      { id: 'txAAAAAAAAAAAAAAAAA5', data: { tipo: 'outro', valor: 10, data: '2026-02-02' } },
    ],
    leads: [
      { id: 'leadAAAAAAAAAAAAAAA1', data: { nome: 'Rui', email: 'rui@example.com', telefone: '912345678', mensagem: 'Quero ver o carro', carroId: 'carAAAAAAAAAAAAAAAA1', carroMarca: 'BMW', carroModelo: 'Série 3', status: 'ativo', origem: 'website', createdAt: ts('2026-05-01T10:00:00Z'), updatedAt: ts('2026-05-01T10:00:00Z') } },
      { id: 'leadAAAAAAAAAAAAAAA2', data: { nome: 'Eva', telefone: '212345678', notas: 'Ligar à tarde', carroId: 'carApagadoAAAAAAAAA9', carroMarca: 'Audi', carroModelo: 'A3', carroPreco: 15000, status: 'em_analise', followUpDate: '2026-06-10T15:30', createdAt: ts('2026-05-02T10:00:00Z') } },
    ],
    notifications: [
      { id: 'notifAAAAAAAAAAAAAA1', data: { tipo: 'follow_up', titulo: 'Follow-up Agendado', mensagem: 'Ligar à Eva', leadId: 'leadAAAAAAAAAAAAAAA2', prioridade: 'media', lido: true, createdAt: ts('2026-05-03T10:00:00Z') } },
    ],
    users: [
      { id: 'userAAAAAAAAAAAAAAA1', data: { authId: 'firebaseUid1', email: 'Admin@Example.com', name: 'Admin', role: 'admin', active: true, requiresPasswordChange: false, createdAt: ts('2026-01-01T10:00:00Z') } },
      { id: 'userAAAAAAAAAAAAAAA2', data: { authId: 'firebaseUid2', email: 'user@example.com', name: 'User', role: 'user', active: false, createdAt: ts('2026-01-02T10:00:00Z') } },
      { id: 'userAAAAAAAAAAAAAAA3', data: { authId: 'firebaseUid3', email: 'semconta@example.com', name: 'Sem Conta', role: 'user' } },
    ],
    settings: [{ id: 'main', data: { theme: 'dark' } }],
  },
});

const USER_MAP = { firebaseUid1: 'auth0|admin1', 'USER@example.com': 'auth0|user2' };

module.exports = { buildBackup, USER_MAP };
