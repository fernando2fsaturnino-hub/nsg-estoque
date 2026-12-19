// ===== Configuração da fazenda =====
// Para levar o app para outra fazenda, troque só este arquivo (e os dados iniciais).

export const firebaseConfig = {
  apiKey: "AIzaSyDs3Evy-CN0vVQg7C3ovUpmvMNjYcqImJA",
  authDomain: "nsg-estoque.firebaseapp.com",
  projectId: "nsg-estoque",
  storageBucket: "nsg-estoque.firebasestorage.app",
  messagingSenderId: "16667622515",
  appId: "1:16667622515:web:02a4087e41a37954873e06"
};

export const FAZENDA = {
  nome: "Fazenda Nossa Senhora das Graças",
  local: "Goianorte – TO",
  // Ponto usado na previsão do tempo da tela inicial (sede da fazenda, pin do Google Maps)
  lat: -8.7976195, lon: -49.0937253,
  proprietario: "Alexandre José Milane",
  responsavel: "Eng. Agr. Fernando Ferreira Saturnino – AgroSatur Consultoria"
};

// E-mail do administrador principal (tem acesso total e cadastra os demais usuários)
// Chave pública de notificações web (Firebase > Cloud Messaging > Configurações da Web > Par de chaves). Vazia até ser configurada.
export const VAPID_KEY = 'BBMpvYKRufiNJLN8NcJgKtvqPBXP-xUzXBwbfLtWXsP_RUkkzCtxvwm3Xcv3435y2nBEtBj_SsDrPuzXLkkIg34';

export const ADMIN_EMAIL = "agrosaturconsultoria@gmail.com";
