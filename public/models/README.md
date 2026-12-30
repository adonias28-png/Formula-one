# APEX GP — Pipeline de Assets Profissionais (.GLB & .HDR)

Este projeto possui um carregador automático (`src/game/assetLoader.ts`) com suporte a **GLTF/GLB**, compressão **Draco offline** (`/draco/`) e mapas de iluminação fotográfica **HDRI (.hdr)** via `RGBELoader` + `PMREMGenerator`.

Se um arquivo `.glb` existir nesta pasta, o simulador substitui automaticamente a malha procedural pelo seu modelo 3D profissional. Se o arquivo não existir, o simulador usa os modelos procedurais nativos sem nenhum erro.

---

## 1. Modelos 3D Plug-and-Play (`public/models/`)

| Arquivo | O que substitui | Dicas no Blender (Export GLB) |
| :--- | :--- | :--- |
| `public/models/car.glb` | Chassi / carroceria do carro F1 do jogador | Comprimento normalizado automaticamente para `5.45m` (+Z para frente). Marque **Compression (Draco)** ao exportar. |
| `public/models/wheel.glb` | Volante F1 do cockpit | Largura normalizada automaticamente para `0.30m`. Nomeie a malha da tela como `Screen_OLED` para receber a telemetria ao vivo (RPM, Marcha, Velocidade, ERS, DRS)! |

### Nomes de nós suportados (opcional)
- `Screen_OLED` / `Display` / `Screen`: recebe automaticamente a textura dinâmica de telemetria OLED em tempo real.
- `DRS_Flap`: flap móvel da asa traseira.

---

## 2. Iluminação Fotográfica HDRI (`public/hdri/`)

O simulador já vem configurado com HDRIs reais **CC0** (Poly Haven) para reflexos realistas na pintura, fibra de carbono, Halo e asfalto:

- `public/hdri/midday.hdr` — Céu ensolarado de meio-dia (`kloofendal_48d_partly_cloudy_puresky`)
- `public/hdri/golden.hdr` — Pôr do sol dourado (`venice_sunset`)
- `public/hdri/overcast.hdr` — Nublado / Chuva (`overcast_soil_puresky`)

Você pode substituir qualquer `.hdr` por outro arquivo equiretangular 1K ou 2K (recomendado: [Poly Haven](https://polyhaven.com/hdris)).
