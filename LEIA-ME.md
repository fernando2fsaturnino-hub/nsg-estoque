# Fazenda Nossa Senhora das Graças – Estoque

Aplicativo de controle de estoque de insumos, aplicações e diesel.
Feito pela AgroSatur Consultoria (Eng. Agr. Fernando Ferreira Saturnino).

## Como gerar o APK
Toda vez que um arquivo é enviado para este repositório, o GitHub monta o APK sozinho
(aba **Actions** → último "Gerar APK" → **Artifacts** → `NSG-Estoque-APK`).

## Onde ficam os dados
Firebase (projeto `nsg-estoque`): Firestore guarda produtos, lotes, movimentações,
aplicações, diesel, talhões, máquinas e usuários. As regras de acesso estão em `firestore.rules`.

## Para levar para outra fazenda
1. Criar um novo projeto no Firebase e um novo repositório no GitHub.
2. Trocar `src/config.js` (configuração do Firebase e nome da fazenda) e `src/dados-iniciais.js` (estoque).
3. Trocar `appId` e `appName` em `capacitor.config.json`.
