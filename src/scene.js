/* ------------------------------------------------------------------
   小鸭子的黄昏骑行 — 3D 舞台
   本文件只负责黄昏场景的搭建：天空、太阳、雾、草地与乡间小路。
   后续任务会在此基础上添加角色、道具与相机交互。

   传统 script：通过 window.DuckScene.createStage 对外暴露舞台。
------------------------------------------------------------------- */
(function () {
  "use strict";

  // ================= 配置 =================

  var CONFIG = {
    camera: {
      fov: 52,
      near: 0.1,
      far: 600,
      // 相机围绕骑行者中部的目标点旋转；具体角度与距离由 cameraRig 管理。
      // T-011：目标点略微抬到鸭子胸口上方，让鸭子与自行车落到画面下半部，
      // 同时保留前方道路、太阳与远山。aimOffsetY 只抬高视线，不改变环绕中心，
      // 因此 drag / zoom / 三个预设的行为保持原样。
      target: [0, 1, 0],
      aimOffsetY: 0.38,
    },
    renderer: {
      exposure: 1.15,
      maxPixelRatio: 2,
    },
    fog: {
      color: 0xf0ae7d,
      near: 55,
      far: 180,
    },
    // T-012：三档画质。索引 0/1/2 分别对应高/中/低。
    // 1/2 档逐步收紧雾距，让远山与远处道具更快沉入雾色，
    // 隐藏尾部实例减少后的裁剪感；0 档恢复 180。
    quality: {
      shadowMapSize: [2048, 1024, 0],
      pixelRatio: [2, 1.5, 1],
      fogFar: [180, 160, 140],
      pollenCount: [120, 50, 0],
      cloudGroups: [6, 5, 3],
      treeCount: [18, 14, 10],
      flowerCount: [140, 90, 50],
    },
    sky: {
      radius: 360,
      widthSegments: 48,
      heightSegments: 24,
      // 画布从上到下；球体赤道（地平线）位于 0.5 处。
      // 相机可见天空大约取 0.40–0.50，这段集中了整条黄昏色带。
      stops: [
        [0.0, "#191534"],
        [0.22, "#211c42"],
        [0.34, "#262045"],
        [0.4, "#2a2450"],
        [0.43, "#45305a"],
        [0.452, "#5c3a5c"],
        [0.468, "#7d4762"],
        [0.482, "#a85a64"],
        [0.492, "#d06f63"],
        [0.5, "#f7b077"],
        [0.508, "#ffcf95"],
        [0.55, "#e8a879"],
        [0.7, "#c98f63"],
        [1.0, "#a97648"],
      ],
    },
    sun: {
      // follow 预设的相机在骑行者右后方 21.8°，画面中心偏向 -Z 左侧。
      // 太阳放在骑行者左前方才能进入 390×844 竖屏跟随构图（见 T-010 说明）。
      position: [-42, 20, -165],
      radius: 13,
      glowRadius: 32,
    },
    mountains: {
      // 2–3 层低多边形山脊：近层稍深、远层更淡，中间留出道路低谷。
      layers: [
        {
          z: -114,
          span: 380,
          columns: 48,
          depth: 8,
          height: 6.6,
          waveA: 2.4,
          waveB: 1.4,
          waveC: 1.8,
          waveD: 1.5,
          waveE: 1.3,
          waveF: 0.55,
          min: 2.2,
          phaseA: 0.7,
          phaseB: 2.1,
          phaseC: 4.3,
          phaseD: 1.7,
          phaseE: 3.2,
          phaseF: 5.6,
          notchX: -40,
          notchWidth: 15,
          notchDepth: 0.82,
          color: 0x4a3247,
          seed: 0x1a2b3c,
        },
        {
          z: -138,
          span: 400,
          columns: 52,
          depth: 10,
          height: 8.4,
          waveA: 2.9,
          waveB: 1.8,
          waveC: 2.2,
          waveD: 1.9,
          waveE: 1.5,
          waveF: 0.6,
          min: 3.0,
          phaseA: 2.2,
          phaseB: 4.4,
          phaseC: 1.1,
          phaseD: 3.1,
          phaseE: 0.4,
          phaseF: 2.4,
          notchX: -43,
          notchWidth: 16,
          notchDepth: 0.84,
          color: 0x5f3d4f,
          seed: 0x2b3c4d,
        },
        {
          z: -162,
          span: 420,
          columns: 56,
          depth: 12,
          height: 9.6,
          waveA: 3.4,
          waveB: 2.1,
          waveC: 2.6,
          waveD: 2.2,
          waveE: 1.7,
          waveF: 0.7,
          min: 3.6,
          phaseA: 3.9,
          phaseB: 0.6,
          phaseC: 2.7,
          phaseD: 5.2,
          phaseE: 1.9,
          phaseF: 4.1,
          notchX: -46,
          notchWidth: 17,
          notchDepth: 0.86,
          color: 0x7a5262,
          seed: 0x3c4d5e,
        },
      ],
    },
    clouds: {
      seed: 0x6d5e4f,
      groups: [
        { x: -120, y: 20.5, z: -158, scale: 4.2, puffs: 5, speed: 0.34, color: 0xffc9b0, phase: 0.3 },
        { x: -92, y: 17.5, z: -132, scale: 3.8, puffs: 4, speed: 0.42, color: 0xffd8b0, phase: 1.6 },
        { x: -84, y: 15.0, z: -160, scale: 3.4, puffs: 4, speed: 0.38, color: 0xffbfa8, phase: 2.9 },
        { x: -58, y: 17.5, z: -172, scale: 3.2, puffs: 3, speed: 0.48, color: 0xffd3b4, phase: 4.2 },
        { x: 10, y: 20.0, z: -138, scale: 4.0, puffs: 5, speed: 0.36, color: 0xffe0bb, phase: 5.1 },
        { x: 30, y: 16.0, z: -150, scale: 3.6, puffs: 4, speed: 0.52, color: 0xffcbb4, phase: 0.9 },
      ],
      despawnZ: -70,
      spawnMinZ: -200,
      spawnMaxZ: -240,
      spawnMinY: 12,
      spawnMaxY: 22,
      bobAmplitude: 0.45,
      bobSpeed: 0.18,
    },
    ground: {
      size: 1200,
      color: 0x8fcc69,
    },
    road: {
      width: 4.4,
      shoulderWidth: 5,
      length: 380,
      centerZ: -160,
      color: 0xd8bf9a,
      shoulderColor: 0xc2a67c,
      height: 0.03,
      shoulderHeight: 0.015,
      // 程序化土路纹理：256×512，沿路方向重复 24 次（每段约 15.8 m）。
      // 每秒滚动 1.5 m 的世界长度，与骑行者 1.5 m/s 的速度一致。
      texture: {
        width: 256,
        height: 512,
        repeatAlong: 24,
        scrollSpeed: 1.5,
        maxAnisotropy: 8,
      },
    },
    pollen: {
      count: 120,
      // 骑行者周围：左右 ±8 m、高度 0.3–3.2 m、前后 -15…+8 m。
      minX: -8,
      maxX: 8,
      minY: 0.3,
      maxY: 3.2,
      minZ: -15,
      maxZ: 8,
      size: 0.055,
      opacity: 0.5,
      color: 0xffe2a8,
      // 鸭子脸、帽子与车把周围留空，避免近景粒子糊住角色。
      clearBox: {
        minX: -0.95,
        maxX: 0.95,
        minY: 0.55,
        maxY: 1.9,
        minZ: -1.4,
        maxZ: 1.4,
      },
    },
    light: {
      sunColor: 0xffc98f,
      sunIntensity: 2.8,
      hemiSkyColor: 0xbdb4de,
      hemiGroundColor: 0x6b5d3d,
      hemiIntensity: 1,
      shadowRadius: 18,
      // 近景暖色补光：位于骑行者的右前方，只给鸭子与车把一点夕阳轮廓，
      // 强度很低、不投影，也不改变整体曝光。
      rimColor: 0xffd6a0,
      rimIntensity: 1.6,
      rimDistance: 6,
      rimDecay: 2,
      rimPosition: [1.4, 2.6, -2.2],
    },
  };

  // ================= 画质工具 =================

  /** 把外部传入的画质层级规整为 0–2 的整数；非法值按最高画质处理。 */
  function normalizeQualityLevel(level) {
    var value =
      typeof level === "number" && isFinite(level) ? Math.round(level) : 0;
    if (value < 0) return 0;
    if (value > 2) return 2;
    return value;
  }

  // ================= 程序化纹理 =================

  /** 竖直渐变的天空纹理，横向分辨率与纵向角度比例一致。 */
  function createSkyTexture() {
    var canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = 512;

    var ctx = canvas.getContext("2d");
    var gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);

    CONFIG.sky.stops.forEach(function (stop) {
      gradient.addColorStop(stop[0], stop[1]);
    });

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 8 位渐变的细微抖动：打断大面积天空上的水平色带。
    var image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    var data = image.data;
    var seed = 0x9e3779b9;
    for (var i = 0; i < data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      var noise = ((seed >>> 24) & 0xff) / 255 - 0.5;
      data[i] += noise * 4.4;
      data[i + 1] += noise * 4.4;
      data[i + 2] += noise * 4.4;
    }
    ctx.putImageData(image, 0, 0);

    var texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  /** 光晕与太阳本体都是低频柔光，关闭 mipmap 以避免圆盘上的接缝。 */
  function createCanvasTexture(canvas) {
    var texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    return texture;
  }

  /** 太阳光晕：柔和、低透明度，叠加在天空上。 */
  function createSunGlowTexture() {
    var size = 256;
    var canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;

    var ctx = canvas.getContext("2d");
    var center = size / 2;
    var gradient = ctx.createRadialGradient(center, center, 0, center, center, center);

    gradient.addColorStop(0, "rgba(255, 228, 166, 0.55)");
    gradient.addColorStop(0.32, "rgba(255, 202, 126, 0.34)");
    gradient.addColorStop(0.58, "rgba(255, 168, 96, 0.16)");
    gradient.addColorStop(0.82, "rgba(255, 138, 74, 0.045)");
    gradient.addColorStop(1, "rgba(255, 130, 70, 0)");

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    return createCanvasTexture(canvas);
  }

  /** 太阳本体：边缘略软但整体清晰的暖色圆盘。 */
  function createSunCoreTexture() {
    var size = 256;
    var canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;

    var ctx = canvas.getContext("2d");
    var center = size / 2;
    var gradient = ctx.createRadialGradient(center, center, 0, center, center, center);

    gradient.addColorStop(0, "rgba(255, 232, 168, 1)");
    gradient.addColorStop(0.56, "rgba(255, 210, 136, 1)");
    gradient.addColorStop(0.7, "rgba(255, 186, 100, 0.98)");
    gradient.addColorStop(0.8, "rgba(255, 164, 82, 0.88)");
    gradient.addColorStop(0.9, "rgba(255, 142, 68, 0.45)");
    gradient.addColorStop(0.97, "rgba(255, 130, 62, 0.1)");
    gradient.addColorStop(1, "rgba(255, 126, 60, 0)");

    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    return createCanvasTexture(canvas);
  }

  // ================= 场景搭建 =================

  function addSky(scene) {
    var material = new THREE.MeshBasicMaterial({
      map: createSkyTexture(),
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    var geometry = new THREE.SphereGeometry(
      CONFIG.sky.radius,
      CONFIG.sky.widthSegments,
      CONFIG.sky.heightSegments,
    );
    var sky = new THREE.Mesh(geometry, material);
    sky.name = "sky";
    sky.renderOrder = -1000;
    sky.frustumCulled = false;
    scene.add(sky);
  }

  function addSun(scene) {
    var glowTexture = createSunGlowTexture();
    var coreTexture = createSunCoreTexture();
    var group = new THREE.Group();
    group.position.set(
      CONFIG.sun.position[0],
      CONFIG.sun.position[1],
      CONFIG.sun.position[2],
    );
    group.name = "sun";

    function createLayer(radius, opacity, blending, map, order) {
      var material = new THREE.MeshBasicMaterial({
        map: map,
        transparent: true,
        opacity: opacity,
        depthWrite: false,
        blending: blending,
        fog: false,
        toneMapped: false,
      });
      // 用平面承载径向渐变纹理；四角完全透明，视觉上仍是圆盘，
      // 且避免了 CircleGeometry 扇形接缝在柔光上的细线。
      var mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(radius * 2, radius * 2),
        material,
      );
      mesh.renderOrder = order;
      return mesh;
    }

    // 大一圈的柔光叠加在天空上；亮核用普通混合保留暖黄色，避免过曝成纯白。
    // 两层同位置，用 renderOrder 固定先光晕后亮核，防止透明排序把亮核冲白。
    group.add(
      createLayer(
        CONFIG.sun.glowRadius,
        0.38,
        THREE.AdditiveBlending,
        glowTexture,
        -901,
      ),
    );
    group.add(
      createLayer(
        CONFIG.sun.radius,
        1,
        THREE.NormalBlending,
        coreTexture,
        -900,
      ),
    );
    scene.add(group);

    return {
      group: group,
      /** 太阳盘面始终正对当前相机；相机环视时不会变成薄片。 */
      faceCamera: function (camera) {
        if (!camera) return;
        group.lookAt(camera.position);
      },
    };
  }

  function addGround(scene) {
    var geometry = new THREE.PlaneGeometry(
      CONFIG.ground.size,
      CONFIG.ground.size,
    );
    var material = new THREE.MeshStandardMaterial({
      color: CONFIG.ground.color,
      roughness: 0.96,
      metalness: 0,
    });
    var ground = new THREE.Mesh(geometry, material);
    ground.name = "ground";
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
  }

  /**
   * 程序化土路纹理：土黄底色 + 细碎深浅斑点 + 极淡车辙与横向起伏。
   * 噪声与色差都压得很低，重复 24 次后仍不会盖过角色。
   */
  function createRoadTexture(renderer) {
    var cfg = CONFIG.road.texture;
    var width = cfg.width;
    var height = cfg.height;
    var canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    var ctx = canvas.getContext("2d");
    var image = ctx.createImageData(width, height);
    var data = image.data;
    var twoPi = Math.PI * 2;

    // 基础土黄略偏暖，与原来纯色的 0xd8bf9a 保持一致。
    var baseR = 216;
    var baseG = 191;
    var baseB = 158;

    function grainAt(x, y) {
      var value = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      return value - Math.floor(value);
    }

    for (var y = 0; y < height; y += 1) {
      var v = y / height;
      for (var x = 0; x < width; x += 1) {
        var u = x / width;

        // 低频斑驳：u / v 方向都用整数周期，保证上下左右都能平铺。
        var mottle =
          Math.sin(twoPi * (v * 2 + 0.35)) * 0.01 +
          Math.sin(twoPi * (u + v * 3 + 0.15)) * 0.008 +
          Math.cos(twoPi * (u * 2 - v * 5 + 0.6)) * 0.005;

        // 两道极淡的车辙，中心在路宽的 30% 与 70% 处。
        var rut =
          Math.exp(-((u - 0.3) / 0.055) * ((u - 0.3) / 0.055)) * 0.03 +
          Math.exp(-((u - 0.7) / 0.06) * ((u - 0.7) / 0.06)) * 0.024;

        // 横向起伏：每段纹理 4 个完整周期，接缝处连续。
        var cross = Math.sin(twoPi * (v * 4 + 0.2)) * 0.006;
        var grain = grainAt(x, y);
        var shade = 1 + mottle - rut + cross + (grain - 0.5) * 0.055;

        // 稀疏的深色小石粒与浅色沙点，比逐像素噪声稍强一档。
        if (grain > 0.988) shade -= 0.045;
        else if (grain < 0.012) shade += 0.045;

        var offset = (y * width + x) * 4;
        data[offset] = Math.max(0, Math.min(255, baseR * shade));
        data[offset + 1] = Math.max(0, Math.min(255, baseG * shade));
        data[offset + 2] = Math.max(0, Math.min(255, baseB * shade));
        data[offset + 3] = 255;
      }
    }
    ctx.putImageData(image, 0, 0);

    // 少量可见但克制的碎石：绘制时在上下方向各复制一份，消除重复接缝。
    var rng =
      window.DuckLogic && typeof window.DuckLogic.createRng === "function"
        ? window.DuckLogic.createRng(0x7a3d19c5)
        : Math.random;
    var pebbles = 950;
    for (var i = 0; i < pebbles; i += 1) {
      var px = rng() * width;
      var py = rng() * height;
      var radius = 0.35 + rng() * 1.25;
      var squash = 0.55 + rng() * 0.65;
      var light = rng() < 0.45;
      var alpha = 0.05 + rng() * 0.1;
      ctx.fillStyle = light
        ? "rgba(249, 233, 205, " + alpha.toFixed(3) + ")"
        : "rgba(98, 76, 52, " + alpha.toFixed(3) + ")";
      var rotation = rng() * Math.PI;

      for (var oy = -height; oy <= height; oy += height) {
        for (var ox = -width; ox <= width; ox += width) {
          ctx.beginPath();
          ctx.ellipse(
            px + ox,
            py + oy,
            radius,
            radius * squash,
            rotation,
            0,
            twoPi,
          );
          ctx.fill();
        }
      }
    }

    var texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(1, cfg.repeatAlong);
    texture.anisotropy = Math.min(
      cfg.maxAnisotropy,
      renderer && renderer.capabilities
        ? renderer.capabilities.getMaxAnisotropy()
        : 1,
    );
    texture.needsUpdate = true;
    return texture;
  }

  function addRoad(scene, renderer) {
    var cfg = CONFIG.road;
    var texture = createRoadTexture(renderer);

    // 略宽的土色路肩，让道路边缘在草地中更容易辨认。
    var shoulder = new THREE.Mesh(
      new THREE.PlaneGeometry(cfg.shoulderWidth, cfg.length),
      new THREE.MeshStandardMaterial({
        color: cfg.shoulderColor,
        roughness: 1,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    );
    shoulder.name = "road-shoulder";
    shoulder.rotation.x = -Math.PI / 2;
    shoulder.position.set(0, cfg.shoulderHeight, cfg.centerZ);
    shoulder.receiveShadow = true;
    scene.add(shoulder);

    // 主路面：宽度 4.4 m，沿 -Z 一直延伸进雾里。
    var road = new THREE.Mesh(
      new THREE.PlaneGeometry(cfg.width, cfg.length),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: texture,
        roughness: 1,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );
    road.name = "road";
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, cfg.height, cfg.centerZ);
    road.receiveShadow = true;
    scene.add(road);

    // offset.y 增大时，纹理特征向 +Z（镜头方向）移动，形成前进感。
    var scrollOffset = 0;
    var tileLength = cfg.length / cfg.texture.repeatAlong;

    function update(dt, reducedMotion) {
      var step = 0;
      if (typeof dt === "number" && isFinite(dt) && dt > 0) {
        step = Math.min(dt, 0.05);
      }
      if (!(step > 0)) return;

      var factor = reducedMotion ? 0.5 : 1;
      scrollOffset =
        (scrollOffset +
          (cfg.texture.scrollSpeed * factor * step) / tileLength) %
        1;
      texture.offset.y = scrollOffset;
    }

    return {
      mesh: road,
      shoulder: shoulder,
      texture: texture,
      update: update,
    };
  }

  function addLights(scene) {
    var cfg = CONFIG.light;

    // 暖色低角度平行光：方向与天空中的太阳一致。
    var sunLight = new THREE.DirectionalLight(cfg.sunColor, cfg.sunIntensity);
    sunLight.name = "sun-light";
    sunLight.position.set(
      CONFIG.sun.position[0],
      CONFIG.sun.position[1],
      CONFIG.sun.position[2],
    );
    sunLight.target.position.set(0, 0, 0);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.left = -cfg.shadowRadius;
    sunLight.shadow.camera.right = cfg.shadowRadius;
    sunLight.shadow.camera.top = cfg.shadowRadius;
    sunLight.shadow.camera.bottom = -cfg.shadowRadius;
    sunLight.shadow.camera.near = 40;
    sunLight.shadow.camera.far = 320;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.02;
    scene.add(sunLight);
    scene.add(sunLight.target);

    // 半球光补足天空的暖色与草地的反弹光。
    var hemiLight = new THREE.HemisphereLight(
      cfg.hemiSkyColor,
      cfg.hemiGroundColor,
      cfg.hemiIntensity,
    );
    hemiLight.name = "hemi-light";
    scene.add(hemiLight);

    // 近景补光：只照亮鸭子与车把附近，制造一点暖色轮廓；不参与阴影。
    var rimLight = new THREE.PointLight(
      cfg.rimColor,
      cfg.rimIntensity,
      cfg.rimDistance,
      cfg.rimDecay,
    );
    rimLight.name = "warm-rim-light";
    rimLight.position.set(
      cfg.rimPosition[0],
      cfg.rimPosition[1],
      cfg.rimPosition[2],
    );
    rimLight.castShadow = false;
    scene.add(rimLight);

    return {
      sun: sunLight,
      hemi: hemiLight,
      rim: rimLight,
    };
  }

  // ================= 远景氛围（远山与云） =================

  var CLOUD_PUFF_TEMPLATES = {
    3: [
      [0, 0, 0, 1.15, 0.5, 0.8],
      [-0.85, -0.06, 0.08, 0.85, 0.42, 0.62],
      [0.85, 0.02, -0.04, 0.9, 0.44, 0.66],
    ],
    4: [
      [-1.0, -0.04, 0.06, 1.0, 0.46, 0.72],
      [0.95, 0, 0, 1.05, 0.5, 0.78],
      [0, 0.38, 0.14, 0.8, 0.4, 0.6],
      [-0.15, -0.22, -0.22, 0.88, 0.38, 0.66],
    ],
    5: [
      [-1.25, -0.05, 0.05, 0.95, 0.44, 0.68],
      [-0.35, 0.18, 0.18, 1.1, 0.52, 0.8],
      [0.65, 0.02, -0.04, 1.0, 0.48, 0.74],
      [1.3, -0.08, 0.06, 0.78, 0.38, 0.58],
      [0.2, -0.26, -0.25, 0.85, 0.36, 0.62],
    ],
  };

  /** 0..1 平滑过渡；用于道路与太阳两侧的山谷遮罩。 */
  function smoothstep(edge0, edge1, value) {
    var span = edge1 - edge0;
    var t = span === 0 ? 0 : (value - edge0) / span;
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    return t * t * (3 - 2 * t);
  }

  /** 山脊高度：低频正弦叠加，中间道路与太阳方向各留一个低谷。 */
  function ridgeHeight(x, cfg) {
    var h =
      cfg.height +
      Math.sin(x * 0.021 + cfg.phaseA) * cfg.waveA +
      Math.sin(x * 0.047 + cfg.phaseB) * cfg.waveB +
      Math.sin(x * 0.0093 + cfg.phaseC) * cfg.waveC +
      Math.sin(x * 0.075 + cfg.phaseD) * cfg.waveD +
      Math.sin(x * 0.16 + cfg.phaseE) * cfg.waveE +
      Math.sin(x * 0.27 + cfg.phaseF) * cfg.waveF;

    if (h < cfg.min) h = cfg.min;

    // 以道路为中心留出低谷，让路面继续消失在雾里。
    h *= smoothstep(7, 24, Math.abs(x));

    // 太阳落点处再压低一段鞍部，避免山脊挡住太阳圆盘。
    var notch = Math.exp(-Math.pow((x - cfg.notchX) / cfg.notchWidth, 2));
    h *= 1 - cfg.notchDepth * notch;
    return h;
  }

  /**
   * 一层静态山脊：非索引三角面 + 顶点色，正面与背面都有，
   * 底部沉入地面，不使用光照与阴影。
   */
  function createMountainLayer(cfg, fogColor) {
    var rng = window.DuckLogic.createRng(cfg.seed);
    var columns = cfg.columns;
    var stepX = cfg.span / columns;
    var halfSpan = cfg.span / 2;
    var baseY = -0.8;
    var crests = [];
    var maxHeight = 0;
    var i;

    for (i = 0; i <= columns; i += 1) {
      var x = -halfSpan + i * stepX;
      var h = ridgeHeight(x, cfg) + (rng() - 0.5) * 0.3;
      if (h < 0) h = 0;
      if (h > maxHeight) maxHeight = h;
      crests.push({
        x: x,
        y: h,
        z: cfg.z + (rng() - 0.5) * cfg.depth * 0.35,
      });
    }

    var baseColor = new THREE.Color(cfg.color);
    var sunTint = new THREE.Color(0xffc286);
    var positions = [];
    var colors = [];

    function addFace(a, b, c, color) {
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      colors.push(
        color.r,
        color.g,
        color.b,
        color.r,
        color.g,
        color.b,
        color.r,
        color.g,
        color.b,
      );
    }

    for (i = 0; i < columns; i += 1) {
      var left = crests[i];
      var right = crests[i + 1];
      var leftCrest = { x: left.x, y: left.y, z: left.z };
      var rightCrest = { x: right.x, y: right.y, z: right.z };
      var leftFoot = { x: left.x, y: baseY, z: left.z + cfg.depth };
      var rightFoot = { x: right.x, y: baseY, z: right.z + cfg.depth };
      var leftBack = { x: left.x, y: baseY, z: left.z - cfg.depth * 0.7 };
      var rightBack = { x: right.x, y: baseY, z: right.z - cfg.depth * 0.7 };

      var heightT = Math.min(1, ((left.y + right.y) * 0.5) / (maxHeight || 1));
      var haze = 0.03 + (1 - heightT) * 0.2;
      var slope = (rightCrest.y - leftCrest.y) / stepX;
      var slopeShade = Math.max(-1, Math.min(1, slope * 1.4));
      var frontColor = baseColor
        .clone()
        .lerp(fogColor, haze)
        .lerp(sunTint, heightT * 0.04)
        .multiplyScalar(0.9 + slopeShade * 0.05 + (rng() - 0.5) * 0.1);

      // 同一四边形拆成两块不同明度的三角面，读起来更像低多边形山体。
      addFace(leftFoot, rightFoot, rightCrest, frontColor);
      addFace(
        leftFoot,
        rightCrest,
        leftCrest,
        frontColor.clone().multiplyScalar(0.9 + rng() * 0.16),
      );

      // 背面压暗一点，绕到侧后方时仍有体块感。
      var backColor = frontColor.clone().multiplyScalar(0.8);
      addFace(leftCrest, rightCrest, rightBack, backColor);
      addFace(
        leftCrest,
        rightBack,
        leftBack,
        backColor.clone().multiplyScalar(0.88 + rng() * 0.12),
      );
    }

    var geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(positions, 3),
    );
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geometry.computeBoundingSphere();

    var material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      fog: true,
      side: THREE.DoubleSide,
    });

    var mesh = new THREE.Mesh(geometry, material);
    mesh.name = "mountain-" + cfg.seed.toString(16);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return mesh;
  }

  /** 低多边形云粒：按面法线朝上程度烘焙明暗，避免黄昏背光下发灰。 */
  function createCloudGeometry() {
    var source = new THREE.IcosahedronGeometry(1, 1);
    var geometry = source.index ? source.toNonIndexed() : source;
    if (geometry !== source) source.dispose();

    var position = geometry.attributes.position;
    var faceColors = new Float32Array(position.count * 3);
    var a = new THREE.Vector3();
    var b = new THREE.Vector3();
    var c = new THREE.Vector3();
    var ab = new THREE.Vector3();
    var ac = new THREE.Vector3();
    var normal = new THREE.Vector3();

    for (var i = 0; i < position.count; i += 3) {
      a.fromBufferAttribute(position, i);
      b.fromBufferAttribute(position, i + 1);
      c.fromBufferAttribute(position, i + 2);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      normal.crossVectors(ab, ac).normalize();

      var up = normal.y * 0.5 + 0.5;
      var centerY = (a.y + b.y + c.y) / 3;
      var shade = 0.72 + up * 0.16 + (centerY + 1) * 0.07;
      if (shade > 1) shade = 1;

      for (var k = 0; k < 3; k += 1) {
        var offset = (i + k) * 3;
        faceColors[offset] = shade;
        faceColors[offset + 1] = shade * 0.95;
        faceColors[offset + 2] = shade * 0.88;
      }
    }

    geometry.setAttribute(
      "color",
      new THREE.BufferAttribute(faceColors, 3),
    );
    geometry.deleteAttribute("uv");
    geometry.deleteAttribute("normal");
    return geometry;
  }

  /** 创建云层（单次 InstancedMesh 绘制），返回更新与销毁接口。 */
  function createClouds(scene) {
    var cfg = CONFIG.clouds;
    var rng = window.DuckLogic.createRng(cfg.seed);
    var states = [];
    var total = 0;

    cfg.groups.forEach(function (group) {
      var count = Math.max(3, Math.min(5, group.puffs));
      var template = CLOUD_PUFF_TEMPLATES[count];
      var puffs = template.map(function (puff) {
        var jitter = 0.9 + rng() * 0.2;
        return {
          ox: puff[0] + (rng() - 0.5) * 0.16,
          oy: puff[1] + (rng() - 0.5) * 0.1,
          oz: puff[2] + (rng() - 0.5) * 0.16,
          sx: puff[3] * jitter,
          sy: puff[4] * jitter,
          sz: puff[5] * jitter,
          rx: rng() * Math.PI * 2,
          ry: rng() * Math.PI * 2,
          rz: rng() * Math.PI * 2,
        };
      });

      states.push({
        x: group.x,
        y: group.y,
        z: group.z,
        scale: group.scale,
        speed: group.speed,
        phase: group.phase,
        color: new THREE.Color(group.color),
        puffs: puffs,
      });
      total += count;
    });

    var geometry = createCloudGeometry();
    var material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      fog: true,
    });
    var mesh = new THREE.InstancedMesh(geometry, material, total);
    mesh.name = "clouds";
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    // 实例分布范围远大于基础几何的包围球，关闭视锥剔除。
    mesh.frustumCulled = false;

    var tmpColor = new THREE.Color();
    var instanceIndex = 0;
    states.forEach(function (cloud) {
      cloud.puffs.forEach(function () {
        tmpColor
          .copy(cloud.color)
          .multiplyScalar(0.95 + rng() * 0.1);
        mesh.setColorAt(instanceIndex, tmpColor);
        instanceIndex += 1;
      });
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    scene.add(mesh);

    var dummy = new THREE.Object3D();
    var qualityLevel = 0;
    var groupPuffCounts = states.map(function (cloud) {
      return cloud.puffs.length;
    });

    /** 只保留前 N 组云的实例；索引之外的云不绘制、不销毁。 */
    function applyQuality(level) {
      var target = normalizeQualityLevel(level);
      if (target < qualityLevel) target = qualityLevel;
      qualityLevel = target;

      var groupLimit = CONFIG.quality.cloudGroups[qualityLevel];
      var count = 0;
      for (var g = 0; g < groupLimit && g < groupPuffCounts.length; g += 1) {
        count += groupPuffCounts[g];
      }
      mesh.count = count;
    }

    /** 重置内部档位后按目标档位重新应用；用于壁纸模式恢复固定 L0。 */
    function resetQuality(level) {
      qualityLevel = 0;
      applyQuality(level);
    }

    function writeMatrices(time, bobFactor) {
      var index = 0;
      var bobAmplitude = cfg.bobAmplitude * bobFactor;

      states.forEach(function (cloud) {
        var bob =
          Math.sin(time * cfg.bobSpeed + cloud.phase) * bobAmplitude;

        cloud.puffs.forEach(function (puff) {
          dummy.position.set(
            cloud.x + puff.ox * cloud.scale,
            cloud.y + bob + puff.oy * cloud.scale,
            cloud.z + puff.oz * cloud.scale,
          );
          dummy.rotation.set(puff.rx, puff.ry, puff.rz);
          dummy.scale.set(
            puff.sx * cloud.scale,
            puff.sy * cloud.scale,
            puff.sz * cloud.scale,
          );
          dummy.updateMatrix();
          mesh.setMatrixAt(index, dummy.matrix);
          index += 1;
        });
      });

      mesh.instanceMatrix.needsUpdate = true;
    }

    function respawn(cloud) {
      cloud.z =
        cfg.spawnMinZ + rng() * (cfg.spawnMaxZ - cfg.spawnMinZ);
      // 避开太阳正前方，防止重生后的云长时间压住太阳圆盘。
      var x = -170 + rng() * 330;
      while (x > -62 && x < -18) {
        x = -170 + rng() * 330;
      }
      cloud.x = x;
      cloud.y =
        cfg.spawnMinY + rng() * (cfg.spawnMaxY - cfg.spawnMinY);
      cloud.speed = 0.3 + rng() * 0.3;
    }

    function update(step, time, reducedMotion) {
      // 减少动态：云漂移降到正常速度的约 25%，上下浮动同时减半。
      var speedFactor = reducedMotion ? 0.25 : 1;
      var bobFactor = reducedMotion ? 0.5 : 1;

      states.forEach(function (cloud) {
        cloud.z += cloud.speed * speedFactor * step;
        if (cloud.z > cfg.despawnZ) {
          respawn(cloud);
        }
      });

      writeMatrices(time, bobFactor);
    }

    writeMatrices(0, 1);
    applyQuality(0);

    return {
      mesh: mesh,
      update: update,
      setQuality: applyQuality,
      resetQuality: resetQuality,
      dispose: function () {
        scene.remove(mesh);
        if (mesh.dispose) mesh.dispose();
        geometry.dispose();
        material.dispose();
      },
    };
  }

  /** 花粉 sprite：圆形径向柔光，边缘完全透明。 */
  function createPollenTexture() {
    var size = 64;
    var canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;

    var ctx = canvas.getContext("2d");
    var center = size / 2;
    var gradient = ctx.createRadialGradient(
      center,
      center,
      0,
      center,
      center,
      center,
    );
    gradient.addColorStop(0, "rgba(255, 255, 255, 1)");
    gradient.addColorStop(0.35, "rgba(255, 255, 255, 0.86)");
    gradient.addColorStop(0.68, "rgba(255, 255, 255, 0.3)");
    gradient.addColorStop(0.88, "rgba(255, 255, 255, 0.06)");
    gradient.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);

    var texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = false;
    texture.minFilter = THREE.LinearFilter;
    return texture;
  }

  /**
   * 近景花粉：单个 THREE.Points（1 个 draw call）。
   * 缓慢下坠 + 轻微横向摇摆；暂停时由 atmosphere 停止推进。
   */
  function createPollen(scene) {
    var cfg = CONFIG.pollen;
    var count = cfg.count;
    var logic = window.DuckLogic;
    var rng = logic.createRng(0x2f6e8d41);
    var clear = cfg.clearBox;

    function insideClearBox(x, y, z) {
      return (
        x > clear.minX &&
        x < clear.maxX &&
        y > clear.minY &&
        y < clear.maxY &&
        z > clear.minZ &&
        z < clear.maxZ
      );
    }

    function pickHome(particle) {
      for (var attempt = 0; attempt < 40; attempt += 1) {
        var x = cfg.minX + rng() * (cfg.maxX - cfg.minX);
        var z = cfg.minZ + rng() * (cfg.maxZ - cfg.minZ);
        var y = cfg.minY + rng() * (cfg.maxY - cfg.minY);
        if (!insideClearBox(x, y, z)) {
          particle.homeX = x;
          particle.homeZ = z;
          particle.y = y;
          return;
        }
      }

      // 极端情况下退化为远离鸭子的固定位置。
      particle.homeX = cfg.minX + rng() * (cfg.maxX - cfg.minX);
      particle.homeZ = cfg.minZ + rng() * (cfg.maxZ - cfg.minZ);
      particle.y = cfg.maxY;
    }

    var positions = new Float32Array(count * 3);
    var states = [];
    var i;

    for (i = 0; i < count; i += 1) {
      var particle = {
        homeX: 0,
        homeZ: 0,
        y: 1,
        fallSpeed: 0.035 + rng() * 0.055,
        swaySpeedX: 0.12 + rng() * 0.22,
        swaySpeedZ: 0.1 + rng() * 0.2,
        ampX: 0.18 + rng() * 0.42,
        ampZ: 0.12 + rng() * 0.34,
        phaseX: rng() * Math.PI * 2,
        phaseZ: rng() * Math.PI * 2,
        phaseY: rng() * Math.PI * 2,
        swayY: 0.02 + rng() * 0.04,
      };
      pickHome(particle);
      states.push(particle);

      positions[i * 3] = particle.homeX + Math.sin(particle.phaseX) * particle.ampX;
      positions[i * 3 + 1] = particle.y;
      positions[i * 3 + 2] = particle.homeZ + Math.cos(particle.phaseZ) * particle.ampZ;
    }

    var geometry = new THREE.BufferGeometry();
    var positionAttribute = new THREE.BufferAttribute(positions, 3);
    positionAttribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", positionAttribute);
    // 粒子分布在相机周围的大范围里，包围球不可靠，关闭视锥剔除。
    geometry.boundingSphere = new THREE.Sphere(
      new THREE.Vector3(0, 1.6, -3.5),
      24,
    );

    var material = new THREE.PointsMaterial({
      color: cfg.color,
      map: createPollenTexture(),
      size: cfg.size,
      sizeAttenuation: true,
      transparent: true,
      opacity: cfg.opacity,
      depthWrite: false,
      depthTest: true,
      alphaTest: 0.01,
      fog: true,
      toneMapped: true,
    });

    var points = new THREE.Points(geometry, material);
    points.name = "pollen";
    points.frustumCulled = false;
    points.castShadow = false;
    points.receiveShadow = false;
    points.renderOrder = 1;
    scene.add(points);

    var qualityLevel = 0;
    var reducedMotion = false;
    var activeCount = count;

    function syncVisibility() {
      // T-012：0 档 120、1 档 50、2 档隐藏；减少动态时也整体隐藏。
      var limit = CONFIG.quality.pollenCount[qualityLevel];
      activeCount = Math.min(count, limit);
      geometry.setDrawRange(0, activeCount);
      points.visible = activeCount > 0 && !reducedMotion;
    }

    function update(dt) {
      if (!points.visible) return;

      var step = 0;
      if (typeof dt === "number" && isFinite(dt) && dt > 0) {
        step = Math.min(dt, 0.05);
      }
      if (!(step > 0)) return;

      for (var index = 0; index < activeCount; index += 1) {
        var p = states[index];
        p.y -= p.fallSpeed * step;
        if (p.y < cfg.minY) {
          pickHome(p);
          p.y = cfg.maxY;
        }

        p.phaseX += p.swaySpeedX * step;
        p.phaseZ += p.swaySpeedZ * step;
        p.phaseY += 0.55 * step;

        var offset = index * 3;
        positions[offset] = p.homeX + Math.sin(p.phaseX) * p.ampX;
        positions[offset + 1] = p.y + Math.sin(p.phaseY) * p.swayY;
        positions[offset + 2] = p.homeZ + Math.cos(p.phaseZ) * p.ampZ;
      }

      positionAttribute.updateRange.offset = 0;
      positionAttribute.updateRange.count = activeCount * 3;
      positionAttribute.needsUpdate = true;
    }

    syncVisibility();

    return {
      points: points,
      update: update,
      setQuality: function (level) {
        var target = normalizeQualityLevel(level);
        if (target < qualityLevel) target = qualityLevel;
        qualityLevel = target;
        syncVisibility();
      },
      resetQuality: function (level) {
        qualityLevel = normalizeQualityLevel(level);
        syncVisibility();
      },
      setReducedMotion: function (flag) {
        reducedMotion = !!flag;
        syncVisibility();
      },
      dispose: function () {
        scene.remove(points);
        geometry.dispose();
        material.map.dispose();
        material.dispose();
      },
    };
  }

  /**
   * 远景氛围控制器：静态远山 + 漂移低多边形云 + 近景花粉 + 路面滚动。
   * update 只在 running 相位推进，暂停时云、花粉与路纹全部冻结。
   */
  function addAtmosphere(scene, options) {
    var fogColor = new THREE.Color(CONFIG.fog.color);
    var mountains = [];
    var i;

    for (i = 0; i < CONFIG.mountains.layers.length; i += 1) {
      var mesh = createMountainLayer(CONFIG.mountains.layers[i], fogColor);
      scene.add(mesh);
      mountains.push(mesh);
    }

    var clouds = createClouds(scene);
    var pollen = createPollen(scene);
    var road = options && options.road;
    var time = 0;
    var reducedMotion = false;

    function update(dt) {
      var logic = window.DuckLogic;
      var step =
        logic && typeof logic.clampDt === "function"
          ? logic.clampDt(dt)
          : typeof dt === "number" && isFinite(dt) && dt > 0
            ? Math.min(dt, 0.05)
            : 0;

      if (!(step > 0)) return;
      time += step;
      clouds.update(step, time, reducedMotion);
      pollen.update(step);
      if (road) {
        road.update(step, reducedMotion);
      }
    }

    function setReducedMotion(flag) {
      reducedMotion = !!flag;
      pollen.setReducedMotion(reducedMotion);
    }

    function setQuality(level) {
      pollen.setQuality(level);
      clouds.setQuality(level);
    }

    /** 重置花粉与云的内部档位，让壁纸模式可以回到 L0。 */
    function resetQuality(level) {
      pollen.resetQuality(level);
      clouds.resetQuality(level);
    }

    function dispose() {
      mountains.forEach(function (mountain) {
        scene.remove(mountain);
        mountain.geometry.dispose();
        mountain.material.dispose();
      });
      mountains.length = 0;
      clouds.dispose();
      pollen.dispose();
    }

    return {
      update: update,
      setReducedMotion: setReducedMotion,
      setQuality: setQuality,
      resetQuality: resetQuality,
      dispose: dispose,
    };
  }

  // ================= 世界道具（对象池） =================

  var WORLD = {
    seed: 0x51ed2701,
    // 初始铺满 +8 到 -100；越过 +12（镜头身后）后回收到 -100..-70 的雾中。
    initialStartZ: 8,
    initialMinZ: -100,
    initialSpan: 108,
    recycleMinZ: -100,
    recycleMaxZ: -70,
    despawnZ: 12,
    counts: {
      tree: 18,
      bush: 14,
      flower: 140,
      grass: 220,
      rock: 12,
      fence: 10,
      mushroom: 10,
    },
    // T-012：只收缩树与花的实例数量；其余道具保持原样。
    qualityCounts: {
      tree: CONFIG.quality.treeCount,
      flower: CONFIG.quality.flowerCount,
    },
    colors: {
      trunk: [0x7a5236, 0x6b452d, 0x875a3b],
      leaf: [0x4f9a48, 0x5caa50, 0x468b45, 0x69b45a, 0x3f7f45],
      bush: [0x4c8f46, 0x5b9f4b, 0x3f7f42, 0x67a852],
      bloom: [
        0xffb347,
        0xff8c42,
        0xf25f5c,
        0xffd166,
        0xf4849b,
        // T-011：奶油白、淡紫、浅粉，拉开花丛的冷暖层次。
        0xfff2d2,
        0xd9c6ef,
        0xf6c3d6,
      ],
      stem: [0x4f8f3d, 0x5c9c46, 0x427d36],
      grass: [
        0x5da84a,
        0x6db94f,
        0x4f9340,
        0x7bc35a,
        // T-011：更深的阴影绿与更亮的受光绿，避免整片同色。
        0x447f39,
        0x8acb68,
        0x69a94a,
      ],
      stone: [0x8c8f95, 0x9a9da3, 0x7c8087, 0xa6a9ae],
      wood: [0x9a6b44, 0x8b5f3c, 0xa9794e],
      mushroomStem: [0xf2e3c6, 0xe8d6b4, 0xf7e9cf],
      mushroomCap: [0xd9534f, 0xc84a44, 0xf3ead9, 0xece0c8],
    },
  };

  /**
   * 创建无限路旁对象池。
   * 所有几何、材质只创建一次；每帧只更新实例矩阵，回收时重写颜色。
   * @param {THREE.Scene} scene
   */
  function createWorld(scene) {
    var logic = window.DuckLogic;
    if (!logic) {
      throw new Error("createWorld 需要 window.DuckLogic");
    }

    var rng = logic.createRng(WORLD.seed);
    var tmpColor = new THREE.Color();
    var dummy = new THREE.Object3D();

    // ---------- 共享材质与几何（每种道具只建一次） ----------
    var materials = {
      leaf: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.92,
        metalness: 0,
        flatShading: true,
      }),
      wood: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.95,
        metalness: 0,
        flatShading: true,
      }),
      bloom: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.7,
        metalness: 0,
        flatShading: true,
      }),
      stone: new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 1,
        metalness: 0,
        flatShading: true,
      }),
    };

    var trunkGeometry = new THREE.CylinderGeometry(0.1, 0.16, 1.1, 6, 1);
    trunkGeometry.translate(0, 0.55, 0);

    // 树冠与灌木共用的圆润球体；花头用更省面的低阶二十面体。
    var sphereGeometry = new THREE.IcosahedronGeometry(1, 1);
    var headGeometry = new THREE.IcosahedronGeometry(1, 0);

    var stemGeometry = new THREE.CylinderGeometry(0.018, 0.024, 1, 4, 1);
    stemGeometry.translate(0, 0.5, 0);

    var bladeGeometry = new THREE.ConeGeometry(1, 1, 4, 1);
    bladeGeometry.translate(0, 0.5, 0);

    var rockGeometry = new THREE.DodecahedronGeometry(1, 0);
    rockGeometry.translate(0, 0.6, 0);

    var postGeometry = new THREE.BoxGeometry(0.14, 1.2, 0.14);
    postGeometry.translate(0, 0.6, 0);

    var railGeometry = new THREE.BoxGeometry(0.09, 0.13, 2.3);

    var mushroomStemGeometry = new THREE.CylinderGeometry(
      0.08,
      0.11,
      0.36,
      6,
      1,
    );
    mushroomStemGeometry.translate(0, 0.18, 0);

    var mushroomCapGeometry = new THREE.SphereGeometry(1, 8, 5);

    // ---------- 池与实例 ----------
    var world = {
      pools: [],
      largeItems: [],
      quality: 0,
      qualityLevel: 0,
      reducedMotion: false,
    };

    function makePool(options) {
      var pool = {
        name: options.name,
        count: options.count,
        // 画质降档时只绘制前 activeCount 个实例；对象本身不销毁。
        activeCount: options.count,
        large: !!options.large,
        footprint: options.footprint || 0,
        lane:
          options.lane ||
          { roadHalf: CONFIG.road.width / 2, min: 2.7, max: 6.5 },
        scaleMin: options.scale[0],
        scaleMax: options.scale[1],
        rotJitter: options.rotJitter || 0,
        pose: options.pose,
        parts: [],
        items: [],
      };

      options.parts.forEach(function (part, partIndex) {
        var mesh = new THREE.InstancedMesh(
          part.geometry,
          part.material,
          options.count * part.perItem,
        );
        mesh.name = "world-" + options.name + "-" + partIndex;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        // 回收会改变实例位置，包围球不可靠，直接关闭视锥剔除。
        mesh.frustumCulled = false;
        mesh.castShadow = !!part.castShadow;
        mesh.receiveShadow = false;
        scene.add(mesh);

        pool.parts.push({
          mesh: mesh,
          perItem: part.perItem,
          palette: part.palette,
        });
      });

      for (var i = 0; i < options.count; i += 1) {
        pool.items.push({
          x: 0,
          z: 0,
          scale: 1,
          rotY: 0,
          footprint: pool.footprint,
        });
      }

      world.pools.push(pool);
      return pool;
    }

    // ---------- 池配置：数量、车道带、尺寸与分部件几何 ----------
    var pools = {
      tree: makePool({
        name: "tree",
        count: WORLD.counts.tree,
        large: true,
        footprint: 1.3,
        lane: { roadHalf: 2.2, min: 3.5, max: 6.8 },
        scale: [0.85, 1.25],
        pose: poseTree,
        parts: [
          {
            geometry: trunkGeometry,
            material: materials.wood,
            perItem: 1,
            castShadow: true,
            palette: WORLD.colors.trunk,
          },
          {
            geometry: sphereGeometry,
            material: materials.leaf,
            perItem: 2,
            castShadow: true,
            palette: WORLD.colors.leaf,
          },
        ],
      }),
      bush: makePool({
        name: "bush",
        count: WORLD.counts.bush,
        large: true,
        footprint: 0.85,
        lane: { roadHalf: 2.2, min: 3.5, max: 6.6 },
        scale: [0.8, 1.2],
        pose: poseBush,
        parts: [
          {
            geometry: sphereGeometry,
            material: materials.leaf,
            perItem: 3,
            castShadow: true,
            palette: WORLD.colors.bush,
          },
        ],
      }),
      flower: makePool({
        name: "flower",
        count: WORLD.counts.flower,
        lane: { roadHalf: 2.2, min: 2.8, max: 6.4 },
        scale: [0.8, 1.3],
        pose: poseFlower,
        parts: [
          {
            geometry: stemGeometry,
            material: materials.wood,
            perItem: 3,
            castShadow: false,
            palette: WORLD.colors.stem,
          },
          {
            geometry: headGeometry,
            material: materials.bloom,
            perItem: 3,
            castShadow: false,
            palette: WORLD.colors.bloom,
          },
        ],
      }),
      grass: makePool({
        name: "grass",
        count: WORLD.counts.grass,
        lane: { roadHalf: 2.2, min: 2.7, max: 6.0 },
        scale: [0.75, 1.3],
        pose: poseGrass,
        parts: [
          {
            geometry: bladeGeometry,
            material: materials.leaf,
            perItem: 3,
            castShadow: false,
            palette: WORLD.colors.grass,
          },
        ],
      }),
      rock: makePool({
        name: "rock",
        count: WORLD.counts.rock,
        large: true,
        footprint: 0.7,
        lane: { roadHalf: 2.2, min: 3.2, max: 6.6 },
        scale: [0.75, 1.2],
        pose: poseRock,
        parts: [
          {
            geometry: rockGeometry,
            material: materials.stone,
            perItem: 1,
            castShadow: true,
            palette: WORLD.colors.stone,
          },
        ],
      }),
      fence: makePool({
        name: "fence",
        count: WORLD.counts.fence,
        large: true,
        footprint: 1.35,
        lane: { roadHalf: 2.2, min: 3.4, max: 6.8 },
        scale: [0.9, 1.1],
        rotJitter: 0.1,
        pose: poseFence,
        parts: [
          {
            geometry: postGeometry,
            material: materials.wood,
            perItem: 2,
            castShadow: true,
            palette: WORLD.colors.wood,
          },
          {
            geometry: railGeometry,
            material: materials.wood,
            perItem: 2,
            castShadow: true,
            palette: WORLD.colors.wood,
          },
        ],
      }),
      mushroom: makePool({
        name: "mushroom",
        count: WORLD.counts.mushroom,
        large: true,
        footprint: 0.35,
        lane: { roadHalf: 2.2, min: 3.0, max: 6.0 },
        scale: [0.8, 1.2],
        pose: poseMushroom,
        parts: [
          {
            geometry: mushroomStemGeometry,
            material: materials.wood,
            perItem: 1,
            castShadow: true,
            palette: WORLD.colors.mushroomStem,
          },
          {
            geometry: mushroomCapGeometry,
            material: materials.bloom,
            perItem: 1,
            castShadow: true,
            palette: WORLD.colors.mushroomCap,
          },
        ],
      }),
    };

    // ---------- 布局与回收 ----------

    function pickHex(palette) {
      var index = Math.floor(rng() * palette.length);
      if (index < 0) index = 0;
      if (index >= palette.length) index = palette.length - 1;
      return palette[index];
    }

    /** 重新随机尺寸、朝向与实例颜色（颜色只在生成/回收时写）。 */
    function randomizeLook(pool, item, index) {
      item.scale = pool.scaleMin + rng() * (pool.scaleMax - pool.scaleMin);
      item.rotY = pool.rotJitter
        ? (rng() * 2 - 1) * pool.rotJitter
        : rng() * Math.PI * 2;

      for (var p = 0; p < pool.parts.length; p += 1) {
        var part = pool.parts[p];
        // 花朵与草按“每株一个色系”着色：同株的几个花头/草叶共享底色，
        // 只在亮度上轻微变化，避免整片花丛变成随机噪点或同色色块。
        var clustered =
          (pool.name === "flower" && p === 1) ||
          (pool.name === "grass" && p === 0);
        var family = clustered ? pickHex(part.palette) : 0;

        for (var slot = 0; slot < part.perItem; slot += 1) {
          if (clustered) {
            tmpColor.setHex(family);
            tmpColor.multiplyScalar(0.88 + rng() * 0.14);
          } else {
            tmpColor.setHex(pickHex(part.palette));
          }
          part.mesh.setColorAt(index * part.perItem + slot, tmpColor);
        }
        part.mesh.instanceColor.needsUpdate = true;
      }
    }

    /** 返回与最近大型道具的间隙；负值表示重叠深度。 */
    function clearanceAt(x, z, radius, exclude) {
      var best = Infinity;

      for (var i = 0; i < world.largeItems.length; i += 1) {
        var other = world.largeItems[i];
        if (other === exclude) continue;

        var dx = other.x - x;
        var dz = other.z - z;
        var gap = Math.sqrt(dx * dx + dz * dz) -
          (radius + other.footprint * other.scale);
        if (gap < best) best = gap;
      }

      return best;
    }

    /** 初始铺满：每个道具占一个 z 槽位，大型道具再做重叠重试。 */
    function placeInitial(pool) {
      var slot = WORLD.initialSpan / pool.count;

      for (var i = 0; i < pool.count; i += 1) {
        var item = pool.items[i];
        randomizeLook(pool, item, i);

        var baseZ = WORLD.initialStartZ - (i + 0.5) * slot;
        var radius = pool.footprint * item.scale;
        var x = 0;
        var z = baseZ;
        var bestX = x;
        var bestZ = z;
        var bestGap = -Infinity;
        var found = false;

        for (var attempt = 0; attempt < 40; attempt += 1) {
          var side = rng() < 0.5 ? -1 : 1;
          x = logic.laneOffset(rng, side, pool.lane);
          z = baseZ + (rng() - 0.5) * slot * 0.5;
          z = Math.max(WORLD.initialMinZ, Math.min(WORLD.initialStartZ, z));

          if (!pool.large) {
            found = true;
            break;
          }

          var gap = clearanceAt(x, z, radius, item);
          if (gap >= 0) {
            found = true;
            break;
          }
          if (gap > bestGap) {
            bestGap = gap;
            bestX = x;
            bestZ = z;
          }
        }

        if (pool.large && !found) {
          x = bestX;
          z = bestZ;
        }

        item.x = x;
        item.z = z;
        if (pool.large) world.largeItems.push(item);
      }
    }

    /** 回收到远处：z 落在 -70..-100，并重新随机车道、尺寸与颜色。 */
    function placeRecycled(pool, item) {
      var radius = pool.footprint * item.scale;
      var x = 0;
      var z = WORLD.recycleMinZ;
      var bestX = x;
      var bestZ = z;
      var bestGap = -Infinity;
      var found = false;

      for (var attempt = 0; attempt < 40; attempt += 1) {
        var side = rng() < 0.5 ? -1 : 1;
        x = logic.laneOffset(rng, side, pool.lane);
        z = logic.recycleTargetZ(rng, WORLD.recycleMinZ, WORLD.recycleMaxZ);

        if (!pool.large) {
          found = true;
          break;
        }

        var gap = clearanceAt(x, z, radius, item);
        if (gap >= 0) {
          found = true;
          break;
        }
        if (gap > bestGap) {
          bestGap = gap;
          bestX = x;
          bestZ = z;
        }
      }

      if (pool.large && !found) {
        x = bestX;
        z = bestZ;
      }

      item.x = x;
      item.z = z;
    }

    // ---------- 实例姿态 ----------

    function setMatrix(mesh, index, x, y, z, rx, ry, rz, sx, sy, sz) {
      dummy.position.set(x, y, z);
      dummy.rotation.set(rx, ry, rz);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    }

    function poseTree(item, i) {
      var s = item.scale;
      var cos = Math.cos(item.rotY);
      var sin = Math.sin(item.rotY);
      var canopies = pools.tree.parts[1].mesh;

      setMatrix(
        pools.tree.parts[0].mesh,
        i,
        item.x,
        0,
        item.z,
        0,
        item.rotY,
        0,
        s,
        s,
        s,
      );
      setMatrix(
        canopies,
        i * 2,
        item.x + cos * 0.26 * s,
        1.48 * s,
        item.z + sin * 0.26 * s,
        0.12,
        item.rotY,
        0.06,
        0.92 * s,
        0.8 * s,
        0.92 * s,
      );
      setMatrix(
        canopies,
        i * 2 + 1,
        item.x - cos * 0.2 * s,
        2.02 * s,
        item.z - sin * 0.2 * s,
        -0.1,
        item.rotY + 0.9,
        0,
        0.64 * s,
        0.58 * s,
        0.64 * s,
      );
    }

    function poseBush(item, i) {
      var s = item.scale;
      var cos = Math.cos(item.rotY);
      var sin = Math.sin(item.rotY);
      var blobs = pools.bush.parts[0].mesh;

      setMatrix(
        blobs,
        i * 3,
        item.x,
        0.44 * s,
        item.z,
        0,
        item.rotY,
        0,
        0.62 * s,
        0.56 * s,
        0.6 * s,
      );
      setMatrix(
        blobs,
        i * 3 + 1,
        item.x + cos * 0.38 * s,
        0.34 * s,
        item.z + sin * 0.38 * s,
        0,
        item.rotY + 0.6,
        0,
        0.42 * s,
        0.36 * s,
        0.42 * s,
      );
      setMatrix(
        blobs,
        i * 3 + 2,
        item.x - cos * 0.3 * s,
        0.52 * s,
        item.z - sin * 0.3 * s,
        0,
        item.rotY + 1.2,
        0,
        0.36 * s,
        0.33 * s,
        0.36 * s,
      );
    }

    function poseFlower(item, i) {
      var s = item.scale;
      var stems = pools.flower.parts[0].mesh;
      var heads = pools.flower.parts[1].mesh;

      for (var k = 0; k < 3; k += 1) {
        var angle = item.rotY + k * 2.0944;
        var ox = Math.cos(angle) * 0.14 * s;
        var oz = Math.sin(angle) * 0.14 * s;
        var height = (0.3 + 0.06 * k) * s;
        var tilt =
          (k - 1) * 0.08 + Math.sin(item.rotY * 1.7 + k * 2.1) * 0.025;
        // 每朵花头的大小与俯仰有轻微差异，避免三朵完全一样。
        var headScale =
          0.095 * s * (0.88 + 0.16 * Math.sin(item.rotY * 2.3 + k * 1.9));
        var headTiltX = Math.sin(item.rotY * 1.3 + k * 2.2) * 0.16;
        var headTiltZ = Math.cos(item.rotY * 0.9 + k * 1.5) * 0.14;

        setMatrix(
          stems,
          i * 3 + k,
          item.x + ox,
          0,
          item.z + oz,
          tilt,
          angle,
          0,
          s,
          height,
          s,
        );
        setMatrix(
          heads,
          i * 3 + k,
          item.x + ox + Math.sin(tilt) * height,
          height,
          item.z + oz,
          headTiltX,
          angle,
          headTiltZ,
          headScale,
          headScale * 0.84,
          headScale,
        );
      }
    }

    function poseGrass(item, i) {
      var s = item.scale;
      var blades = pools.grass.parts[0].mesh;

      for (var k = 0; k < 3; k += 1) {
        var angle = item.rotY + k * 2.0944;
        var ox = Math.cos(angle) * 0.05 * s;
        var oz = Math.sin(angle) * 0.05 * s;
        var heightJitter =
          0.9 + 0.14 * Math.sin(item.rotY * 2.1 + k * 2.4);
        var widthJitter =
          0.92 + 0.12 * Math.cos(item.rotY * 1.6 + k * 1.7);
        var lean =
          0.08 + Math.sin(item.rotY * 1.2 + k * 2.6) * 0.05;

        setMatrix(
          blades,
          i * 3 + k,
          item.x + ox,
          0,
          item.z + oz,
          (k - 1) * 0.22,
          angle,
          lean,
          0.09 * s * widthJitter,
          (0.3 + 0.07 * k) * s * heightJitter,
          0.09 * s * widthJitter,
        );
      }
    }

    function poseRock(item, i) {
      var s = item.scale;
      setMatrix(
        pools.rock.parts[0].mesh,
        i,
        item.x,
        0.1 * s,
        item.z,
        item.rotY * 0.2,
        item.rotY,
        0,
        0.6 * s,
        0.42 * s,
        0.68 * s,
      );
    }

    function poseFence(item, i) {
      var s = item.scale;
      var cos = Math.cos(item.rotY);
      var sin = Math.sin(item.rotY);
      var half = 1.15 * s;
      var px = sin * half;
      var pz = cos * half;
      var posts = pools.fence.parts[0].mesh;
      var rails = pools.fence.parts[1].mesh;

      setMatrix(
        posts,
        i * 2,
        item.x - px,
        0,
        item.z - pz,
        0,
        item.rotY,
        0,
        s,
        s,
        s,
      );
      setMatrix(
        posts,
        i * 2 + 1,
        item.x + px,
        0,
        item.z + pz,
        0,
        item.rotY,
        0,
        s,
        s,
        s,
      );
      setMatrix(
        rails,
        i * 2,
        item.x,
        0.52 * s,
        item.z,
        0,
        item.rotY,
        0,
        s,
        s,
        s,
      );
      setMatrix(
        rails,
        i * 2 + 1,
        item.x,
        0.94 * s,
        item.z,
        0,
        item.rotY,
        0,
        s,
        s,
        s,
      );
    }

    function poseMushroom(item, i) {
      var s = item.scale;
      setMatrix(
        pools.mushroom.parts[0].mesh,
        i,
        item.x,
        0,
        item.z,
        0,
        item.rotY,
        0,
        s,
        s,
        s,
      );
      setMatrix(
        pools.mushroom.parts[1].mesh,
        i,
        item.x,
        0.3 * s,
        item.z,
        0,
        item.rotY,
        0,
        0.3 * s,
        0.2 * s,
        0.3 * s,
      );
    }

    // ---------- 更新与回收 ----------

    function update(dt, speed) {
      var step = logic.clampDt(dt);
      var velocity =
        typeof speed === "number" && isFinite(speed) ? speed : 0;

      for (var p = 0; p < world.pools.length; p += 1) {
        var pool = world.pools[p];

        // 只推进活动实例；降档后隐藏的尾部实例保持原状。
        for (var i = 0; i < pool.activeCount; i += 1) {
          var item = pool.items[i];
          item.z = logic.advanceDistance(item.z, velocity, step);

          if (logic.shouldRecycle(item.z, WORLD.despawnZ)) {
            randomizeLook(pool, item, i);
            placeRecycled(pool, item);
          }

          pool.pose(item, i);
        }

        for (var part = 0; part < pool.parts.length; part += 1) {
          pool.parts[part].mesh.instanceMatrix.needsUpdate = true;
        }
      }
    }

    /**
     * 应用画质档位：通过每个池的 activeCount 截断实例绘制范围。
     * 只降不升；重复调用同一档位幂等，不销毁任何对象。
     */
    function applyQuality(level) {
      var target = normalizeQualityLevel(level);
      if (target < world.qualityLevel) target = world.qualityLevel;
      world.qualityLevel = target;
      world.quality = target;

      for (var p = 0; p < world.pools.length; p += 1) {
        var pool = world.pools[p];
        var counts = WORLD.qualityCounts[pool.name];
        var active = counts ? counts[target] : pool.count;
        active = Math.min(pool.count, Math.max(0, active));
        pool.activeCount = active;

        for (var part = 0; part < pool.parts.length; part += 1) {
          var mesh = pool.parts[part].mesh;
          mesh.count = active * pool.parts[part].perItem;
          mesh.instanceMatrix.needsUpdate = true;
        }
      }
    }

    // ---------- 初始化 ----------

    world.pools.forEach(placeInitial);

    world.pools.forEach(function (pool) {
      for (var i = 0; i < pool.count; i += 1) {
        pool.pose(pool.items[i], i);
      }
      for (var p = 0; p < pool.parts.length; p += 1) {
        pool.parts[p].mesh.instanceMatrix.needsUpdate = true;
      }
    });

    world.update = update;
    world.setQuality = applyQuality;
    world.resetQuality = function (level) {
      // 先清掉只降不升的档位，再按目标重新应用实例数。
      world.qualityLevel = 0;
      applyQuality(level);
    };
    world.setReducedMotion = function (flag) {
      world.reducedMotion = !!flag;
    };
    world.dispose = function () {
      var geometryList = [];
      var materialList = [];

      world.pools.forEach(function (pool) {
        pool.parts.forEach(function (part) {
          scene.remove(part.mesh);
          if (geometryList.indexOf(part.mesh.geometry) === -1) {
            geometryList.push(part.mesh.geometry);
          }
          if (materialList.indexOf(part.mesh.material) === -1) {
            materialList.push(part.mesh.material);
          }
          if (part.mesh.dispose) part.mesh.dispose();
        });
      });

      geometryList.forEach(function (geometry) {
        geometry.dispose();
      });
      materialList.forEach(function (material) {
        material.dispose();
      });

      world.pools.length = 0;
      world.largeItems.length = 0;
    };

    return world;
  }

  // ================= 骑行者（自行车） =================

  /**
   * 把同一父级下、共享同一材质、且彼此不做相对动画的兄弟网格合并。
   * 只烘焙网格相对父级的局部矩阵；父级 Group 的动画（车轮、曲柄、头、
   * 围巾、腿等）保持不变。用于把角色的 draw call 压到预算内。
   */
  function mergeRigidSiblings(root) {
    var parents = [root];
    root.traverse(function (object) {
      if (object !== root) parents.push(object);
    });

    function mergeMeshes(meshes, material, parent) {
      var sources = [];
      var total = 0;
      var hasNormals = true;
      var i;

      for (i = 0; i < meshes.length; i += 1) {
        var mesh = meshes[i];
        mesh.updateMatrix();
        var geometry = mesh.geometry.index
          ? mesh.geometry.toNonIndexed()
          : mesh.geometry.clone();
        geometry.applyMatrix4(mesh.matrix);

        var position = geometry.attributes.position;
        if (!position) {
          geometry.dispose();
          continue;
        }
        if (!geometry.attributes.normal) hasNormals = false;
        sources.push(geometry);
        total += position.count;
      }

      if (sources.length < 2 || total <= 0) {
        sources.forEach(function (source) {
          source.dispose();
        });
        return null;
      }

      var positions = new Float32Array(total * 3);
      var normals = hasNormals ? new Float32Array(total * 3) : null;
      var cursor = 0;

      sources.forEach(function (source) {
        var position = source.attributes.position;
        positions.set(position.array, cursor * 3);
        if (normals) {
          normals.set(source.attributes.normal.array, cursor * 3);
        }
        cursor += position.count;
      });

      var mergedGeometry = new THREE.BufferGeometry();
      mergedGeometry.setAttribute(
        "position",
        new THREE.BufferAttribute(positions, 3),
      );
      if (normals) {
        mergedGeometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
      } else {
        mergedGeometry.computeVertexNormals();
      }
      mergedGeometry.computeBoundingSphere();

      sources.forEach(function (source) {
        source.dispose();
      });

      var mergedMesh = new THREE.Mesh(mergedGeometry, material);
      mergedMesh.name = parent.name ? parent.name + "-merged" : "merged";
      mergedMesh.castShadow = true;
      mergedMesh.receiveShadow = false;
      parent.add(mergedMesh);
      return mergedMesh;
    }

    parents.forEach(function (parent) {
      var direct = [];
      for (var c = 0; c < parent.children.length; c += 1) {
        var child = parent.children[c];
        if (child.isMesh && !child.isInstancedMesh) direct.push(child);
      }
      if (direct.length < 2) return;

      var entries = [];
      var byMaterial = {};
      direct.forEach(function (mesh) {
        var material = mesh.material;
        if (!material || Array.isArray(material)) return;
        var key = material.uuid;
        if (!byMaterial[key]) {
          byMaterial[key] = { material: material, meshes: [] };
          entries.push(byMaterial[key]);
        }
        byMaterial[key].meshes.push(mesh);
      });

      entries.forEach(function (entry) {
        if (entry.meshes.length < 2) return;
        var merged = mergeMeshes(entry.meshes, entry.material, parent);
        if (!merged) return;
        entry.meshes.forEach(function (mesh) {
          parent.remove(mesh);
        });
      });
    });
  }

  /**
   * 一辆程序化生成的砖红色复古自行车。
   * 车头朝 -Z；轮心 y=0.33，轮胎外缘正好落在 y=0。
   */
  function createBike() {
    var WHEEL_RADIUS = 0.33;
    var REAR_Z = 0.52;
    var FRONT_Z = -0.52;
    var BB = [0, 0.36, 0.1];
    var SEAT_TOP = [0, 0.86, 0.28];
    var HEAD_TOP = [0, 0.94, -0.34];
    var HEAD_BOTTOM = [0, 0.62, -0.4];

    var group = new THREE.Group();
    group.name = "bike";

    // ---------- 共享材质 ----------
    var materials = {
      frame: new THREE.MeshStandardMaterial({
        color: 0xb5432f,
        roughness: 0.5,
        metalness: 0.18,
        flatShading: true,
      }),
      tire: new THREE.MeshStandardMaterial({
        color: 0x2e2823,
        roughness: 0.95,
        metalness: 0,
        flatShading: true,
      }),
      rim: new THREE.MeshStandardMaterial({
        color: 0xf1e2c2,
        roughness: 0.5,
        metalness: 0.3,
        flatShading: true,
      }),
      metal: new THREE.MeshStandardMaterial({
        color: 0xc4b49a,
        roughness: 0.38,
        metalness: 0.75,
        flatShading: true,
      }),
      darkMetal: new THREE.MeshStandardMaterial({
        color: 0x4a423a,
        roughness: 0.55,
        metalness: 0.6,
        flatShading: true,
      }),
      saddle: new THREE.MeshStandardMaterial({
        color: 0x8a5634,
        roughness: 0.85,
        metalness: 0.05,
        flatShading: true,
      }),
      rattan: new THREE.MeshStandardMaterial({
        color: 0xd8a45c,
        roughness: 0.88,
        metalness: 0,
        flatShading: true,
        side: THREE.DoubleSide,
      }),
      rattanDark: new THREE.MeshStandardMaterial({
        color: 0xb57e3e,
        roughness: 0.9,
        metalness: 0,
        flatShading: true,
      }),
      stem: new THREE.MeshStandardMaterial({
        color: 0x4f8f3d,
        roughness: 0.8,
        metalness: 0,
        flatShading: true,
      }),
      brass: new THREE.MeshStandardMaterial({
        color: 0xe2b75c,
        roughness: 0.32,
        metalness: 0.5,
        flatShading: true,
      }),
      flowerCenter: new THREE.MeshStandardMaterial({
        color: 0xffe6a8,
        roughness: 0.65,
        metalness: 0,
        flatShading: true,
      }),
      petals: [
        new THREE.MeshStandardMaterial({
          color: 0xff9e5a,
          roughness: 0.7,
          metalness: 0,
          flatShading: true,
        }),
        new THREE.MeshStandardMaterial({
          color: 0xf06b7a,
          roughness: 0.7,
          metalness: 0,
          flatShading: true,
        }),
        new THREE.MeshStandardMaterial({
          color: 0xffd166,
          roughness: 0.7,
          metalness: 0,
          flatShading: true,
        }),
        new THREE.MeshStandardMaterial({
          color: 0xf7a6b8,
          roughness: 0.7,
          metalness: 0,
          flatShading: true,
        }),
      ],
    };

    // ---------- 共享几何 ----------
    // 所有管件共用一个单位圆柱，靠缩放与四元数摆放，避免重复建几何。
    var unitTube = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
    var sphereGeometry = new THREE.SphereGeometry(1, 10, 7);
    var flowerHeadGeometry = new THREE.IcosahedronGeometry(1, 0);

    // 轮平面为 YZ：Torus 默认在 XY，绕 Y 轴旋转后法线指向 X。
    var tireGeometry = new THREE.TorusGeometry(0.295, 0.035, 8, 28);
    tireGeometry.rotateY(Math.PI / 2);
    var rimGeometry = new THREE.TorusGeometry(0.265, 0.012, 6, 24);
    rimGeometry.rotateY(Math.PI / 2);
    var hubGeometry = new THREE.CylinderGeometry(0.032, 0.032, 0.1, 10);
    hubGeometry.rotateZ(Math.PI / 2);
    var flangeGeometry = new THREE.CylinderGeometry(0.046, 0.046, 0.012, 10);
    flangeGeometry.rotateZ(Math.PI / 2);
    var axleGeometry = new THREE.CylinderGeometry(0.008, 0.008, 0.14, 6);
    axleGeometry.rotateZ(Math.PI / 2);

    var chainringGeometry = new THREE.TorusGeometry(0.1, 0.018, 6, 20);
    chainringGeometry.rotateY(Math.PI / 2);
    var chainringHubGeometry = new THREE.CylinderGeometry(0.032, 0.032, 0.02, 10);
    chainringHubGeometry.rotateZ(Math.PI / 2);

    var pedalGeometry = new THREE.BoxGeometry(0.065, 0.026, 0.095);

    var basketSideGeometry = new THREE.CylinderGeometry(
      0.16,
      0.13,
      0.18,
      10,
      1,
      true,
    );
    var basketBottomGeometry = new THREE.CircleGeometry(0.129, 10);
    var basketTopRimGeometry = new THREE.TorusGeometry(0.16, 0.012, 5, 16);
    basketTopRimGeometry.rotateX(Math.PI / 2);
    var basketBottomRimGeometry = new THREE.TorusGeometry(0.131, 0.009, 4, 14);
    basketBottomRimGeometry.rotateX(Math.PI / 2);
    var basketWeaveGeometry = new THREE.TorusGeometry(0.145, 0.006, 4, 14);
    basketWeaveGeometry.rotateX(Math.PI / 2);

    var UP = new THREE.Vector3(0, 1, 0);

    function addMesh(geometry, material, parent) {
      var mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      (parent || group).add(mesh);
      return mesh;
    }

    /** 在 a、b 两点之间放一根圆柱；a、b 使用 [x, y, z]。 */
    function tubeBetween(a, b, radius, material, parent) {
      var start = new THREE.Vector3(a[0], a[1], a[2]);
      var end = new THREE.Vector3(b[0], b[1], b[2]);
      var delta = new THREE.Vector3().subVectors(end, start);
      var length = delta.length();
      var mesh = addMesh(unitTube, material, parent);
      mesh.position.copy(start).addScaledVector(delta, 0.5);
      mesh.quaternion.setFromUnitVectors(UP, delta.normalize());
      mesh.scale.set(radius, Math.max(length, 0.0001), radius);
      return mesh;
    }

    function addSphere(material, x, y, z, sx, sy, sz, parent) {
      var mesh = addMesh(sphereGeometry, material, parent);
      mesh.position.set(x, y, z);
      mesh.scale.set(sx, sy, sz);
      return mesh;
    }

    // ---------- 车轮 ----------
    function createWheel(name, z) {
      var wheel = new THREE.Group();
      wheel.name = name;
      wheel.position.set(0, WHEEL_RADIUS, z);

      addMesh(tireGeometry, materials.tire, wheel);
      addMesh(rimGeometry, materials.rim, wheel);

      for (var i = 0; i < 12; i += 1) {
        var angle = (i / 12) * Math.PI * 2;
        var cos = Math.cos(angle);
        var sin = Math.sin(angle);
        tubeBetween(
          [0, cos * 0.025, sin * 0.025],
          [0, cos * 0.262, sin * 0.262],
          0.0045,
          materials.metal,
          wheel,
        );
      }

      addMesh(hubGeometry, materials.metal, wheel);
      addMesh(flangeGeometry, materials.rim, wheel).position.x = 0.032;
      addMesh(flangeGeometry, materials.rim, wheel).position.x = -0.032;
      addMesh(axleGeometry, materials.darkMetal, wheel);

      group.add(wheel);
      return wheel;
    }

    var wheelRear = createWheel("wheel-rear", REAR_Z);
    var wheelFront = createWheel("wheel-front", FRONT_Z);

    // ---------- 车架 ----------
    // 主三角与头管。
    tubeBetween(BB, SEAT_TOP, 0.032, materials.frame);
    tubeBetween(SEAT_TOP, HEAD_TOP, 0.032, materials.frame);
    tubeBetween(BB, HEAD_BOTTOM, 0.034, materials.frame);
    tubeBetween(HEAD_BOTTOM, HEAD_TOP, 0.038, materials.frame);

    // 五通外壳、座管束与头管下方的叉肩。
    tubeBetween([-0.075, 0.36, 0.1], [0.075, 0.36, 0.1], 0.047, materials.metal);
    tubeBetween([-0.042, 0.86, 0.28], [0.042, 0.86, 0.28], 0.04, materials.frame);
    tubeBetween([-0.058, 0.616, -0.4], [0.058, 0.616, -0.4], 0.034, materials.frame);

    // 后三角：左右后下叉与后上叉。
    tubeBetween([-0.05, 0.36, 0.1], [-0.06, 0.33, REAR_Z], 0.022, materials.frame);
    tubeBetween([0.05, 0.36, 0.1], [0.06, 0.33, REAR_Z], 0.022, materials.frame);
    tubeBetween(
      [-0.032, 0.85, 0.285],
      [-0.06, 0.33, REAR_Z],
      0.019,
      materials.frame,
    );
    tubeBetween(
      [0.032, 0.85, 0.285],
      [0.06, 0.33, REAR_Z],
      0.019,
      materials.frame,
    );

    // 前叉：两片叉腿从叉肩落到前轴。
    tubeBetween(
      [-0.045, 0.615, -0.4],
      [-0.07, 0.33, FRONT_Z],
      0.022,
      materials.frame,
    );
    tubeBetween(
      [0.045, 0.615, -0.4],
      [0.07, 0.33, FRONT_Z],
      0.022,
      materials.frame,
    );

    // 座杆与坐垫。
    tubeBetween([0, 0.84, 0.285], [0, 0.945, 0.272], 0.016, materials.metal);

    var saddle = new THREE.Group();
    saddle.name = "bike-saddle";
    saddle.position.set(0, 0.945, 0.27);
    group.add(saddle);
    addSphere(materials.saddle, 0, 0.02, 0.03, 0.15, 0.045, 0.08, saddle);
    addSphere(materials.saddle, 0, 0.016, -0.02, 0.115, 0.036, 0.06, saddle);
    addSphere(materials.saddle, 0, 0.002, -0.07, 0.07, 0.034, 0.075, saddle);

    // ---------- 车把、握把与铜铃 ----------
    var barY = 1.02;
    var barZ = -0.385;
    tubeBetween([0, 0.94, -0.34], [0, 1.015, barZ], 0.019, materials.metal);
    tubeBetween([-0.19, barY, barZ], [0.19, barY, barZ], 0.016, materials.metal);
    addSphere(materials.metal, -0.19, barY, barZ, 0.018, 0.018, 0.018);
    addSphere(materials.metal, 0.19, barY, barZ, 0.018, 0.018, 0.018);
    // 握把向外并略向后掠，总宽约 0.5 m。
    tubeBetween([-0.19, barY, barZ], [-0.25, barY, -0.345], 0.023, materials.saddle);
    tubeBetween([0.19, barY, barZ], [0.25, barY, -0.345], 0.023, materials.saddle);
    addSphere(materials.saddle, -0.25, barY, -0.345, 0.023, 0.023, 0.023);
    addSphere(materials.saddle, 0.25, barY, -0.345, 0.023, 0.023, 0.023);

    tubeBetween([0.11, 1.032, barZ], [0.11, 1.052, barZ], 0.008, materials.metal);
    addSphere(materials.brass, 0.11, 1.055, barZ, 0.034, 0.026, 0.034);
    tubeBetween(
      [0.128, 1.056, barZ],
      [0.158, 1.048, -0.41],
      0.005,
      materials.metal,
    );

    // ---------- 曲柄、链轮与踏板 ----------
    var crank = new THREE.Group();
    crank.name = "bike-crank";
    crank.position.set(BB[0], BB[1], BB[2]);
    group.add(crank);

    addMesh(chainringGeometry, materials.darkMetal, crank).position.x = 0.055;
    addMesh(chainringHubGeometry, materials.metal, crank).position.x = 0.055;
    for (var tooth = 0; tooth < 5; tooth += 1) {
      var toothAngle = (tooth / 5) * Math.PI * 2;
      tubeBetween(
        [0.055, Math.cos(toothAngle) * 0.025, Math.sin(toothAngle) * 0.025],
        [0.055, Math.cos(toothAngle) * 0.092, Math.sin(toothAngle) * 0.092],
        0.007,
        materials.darkMetal,
        crank,
      );
    }

    // 右曲柄朝前下方，左曲柄朝后上方，初始角度相差 180 度。
    tubeBetween([0.095, 0, 0], [0.095, -0.1, -0.1], 0.013, materials.darkMetal, crank);
    tubeBetween(
      [-0.095, 0, 0],
      [-0.095, 0.1, 0.1],
      0.013,
      materials.darkMetal,
      crank,
    );
    tubeBetween(
      [0.095, -0.1, -0.1],
      [0.155, -0.1, -0.1],
      0.007,
      materials.metal,
      crank,
    );
    tubeBetween(
      [-0.095, 0.1, 0.1],
      [-0.155, 0.1, 0.1],
      0.007,
      materials.metal,
      crank,
    );

    function createPedal(name, x, y, z) {
      var pedal = new THREE.Group();
      pedal.name = name;
      pedal.position.set(x, y, z);
      addMesh(pedalGeometry, materials.darkMetal, pedal);
      crank.add(pedal);
      return pedal;
    }

    var pedalRight = createPedal("pedal-right", 0.155, -0.1, -0.1);
    var pedalLeft = createPedal("pedal-left", -0.155, 0.1, 0.1);

    // ---------- 车篮与花 ----------
    var basket = new THREE.Group();
    basket.name = "bike-basket";
    basket.position.set(0, 0.84, -0.62);
    group.add(basket);

    addMesh(basketSideGeometry, materials.rattan, basket);
    var basketBottom = addMesh(
      basketBottomGeometry,
      materials.rattanDark,
      basket,
    );
    basketBottom.rotation.x = -Math.PI / 2;
    basketBottom.position.y = -0.085;
    addMesh(basketTopRimGeometry, materials.rattanDark, basket).position.y = 0.09;
    addMesh(basketBottomRimGeometry, materials.rattanDark, basket).position.y =
      -0.085;
    addMesh(basketWeaveGeometry, materials.rattanDark, basket).position.y = -0.03;

    for (var strip = 0; strip < 8; strip += 1) {
      var stripAngle = (strip / 8) * Math.PI * 2;
      var stripCos = Math.cos(stripAngle);
      var stripSin = Math.sin(stripAngle);
      tubeBetween(
        [stripCos * 0.131, -0.088, stripSin * 0.131],
        [stripCos * 0.159, 0.088, stripSin * 0.159],
        0.0075,
        materials.rattanDark,
        basket,
      );
    }

    // 车篮支架：上端挂车把，下端连前轴，避免悬空。
    tubeBetween([-0.13, 1.0, -0.4], [-0.13, 0.915, -0.47], 0.007, materials.metal);
    tubeBetween([0.13, 1.0, -0.4], [0.13, 0.915, -0.47], 0.007, materials.metal);
    tubeBetween([-0.09, 0.755, -0.7], [-0.07, 0.33, FRONT_Z], 0.007, materials.metal);
    tubeBetween([0.09, 0.755, -0.7], [0.07, 0.33, FRONT_Z], 0.007, materials.metal);

    // 篮中四朵小花：细茎加彩色花头。
    var flowers = [
      [0.045, 0.02, 0.16, 0.03, 0.0],
      [-0.05, -0.015, 0.19, -0.035, 0.025],
      [0.005, -0.06, 0.145, 0.02, 0.03],
      [-0.02, 0.062, 0.17, 0.015, -0.04],
    ];
    for (var f = 0; f < flowers.length; f += 1) {
      var flower = flowers[f];
      var flowerTop = [
        flower[0] + flower[3],
        flower[2],
        flower[1] + flower[4],
      ];
      tubeBetween(
        [flower[0], -0.06, flower[1]],
        flowerTop,
        0.0045,
        materials.stem,
        basket,
      );
      var head = addMesh(
        flowerHeadGeometry,
        materials.petals[f % materials.petals.length],
        basket,
      );
      head.position.set(flowerTop[0], flowerTop[1], flowerTop[2]);
      head.scale.set(0.036, 0.034, 0.036);
      var center = addMesh(flowerHeadGeometry, materials.flowerCenter, basket);
      center.position.set(flowerTop[0], flowerTop[1] + 0.016, flowerTop[2] + 0.03);
      center.scale.set(0.012, 0.012, 0.012);
    }

    // 所有部件都参与投影，地面已经开启 receiveShadow。
    group.traverse(function (object) {
      if (object.isMesh) {
        object.castShadow = true;
      }
    });

    // 自行车各部件在各自父级内是静态的，按材质合并可显著减少 draw call。
    mergeRigidSiblings(group);

    return {
      group: group,
      wheelFront: wheelFront,
      wheelRear: wheelRear,
      crank: crank,
      pedalLeft: pedalLeft,
      pedalRight: pedalRight,
      saddle: saddle,
      wheelRadius: WHEEL_RADIUS,
    };
  }

  /**
   * 坐在自行车坐垫上的奶黄色卡通小鸭。
   * 只创建静态模型与动画层级，不做任何逐帧更新。所有位置都以
   * rider 坐标（自行车车架坐标，原点在地面两轮之间）书写。
   * @param {Object} bike createBike() 的返回值，用于读取踏板初始位置
   */
  function createDuck(bike) {
    var group = new THREE.Group();
    group.name = "duck";

    // ---------- 共享材质 ----------
    var materials = {
      body: new THREE.MeshStandardMaterial({
        color: 0xf7d64a,
        roughness: 0.82,
        metalness: 0,
        flatShading: true,
      }),
      wing: new THREE.MeshStandardMaterial({
        color: 0xf0cd41,
        roughness: 0.84,
        metalness: 0,
        flatShading: true,
      }),
      beak: new THREE.MeshStandardMaterial({
        color: 0xf08a3c,
        roughness: 0.78,
        metalness: 0,
        flatShading: true,
      }),
      scarf: new THREE.MeshStandardMaterial({
        color: 0xd84f45,
        roughness: 0.88,
        metalness: 0,
        flatShading: true,
      }),
      hat: new THREE.MeshStandardMaterial({
        color: 0xe6cf95,
        roughness: 0.92,
        metalness: 0,
        flatShading: true,
      }),
      hatRibbon: new THREE.MeshStandardMaterial({
        color: 0xc9423b,
        roughness: 0.86,
        metalness: 0,
        flatShading: true,
        side: THREE.DoubleSide,
      }),
      eye: new THREE.MeshStandardMaterial({
        color: 0x221a14,
        roughness: 0.35,
        metalness: 0,
        flatShading: true,
      }),
      eyeShine: new THREE.MeshStandardMaterial({
        color: 0xfff8e2,
        roughness: 0.3,
        metalness: 0,
        flatShading: true,
      }),
      blush: new THREE.MeshStandardMaterial({
        color: 0xf0a06a,
        roughness: 0.9,
        metalness: 0,
        flatShading: true,
      }),
      flower: new THREE.MeshStandardMaterial({
        color: 0xf5b0a2,
        roughness: 0.72,
        metalness: 0,
        flatShading: true,
      }),
      flowerCenter: new THREE.MeshStandardMaterial({
        color: 0xf3a33c,
        roughness: 0.7,
        metalness: 0,
        flatShading: true,
      }),
    };

    // ---------- 共享几何 ----------
    var sphereGeometry = new THREE.SphereGeometry(1, 12, 9);
    var smallSphereGeometry = new THREE.SphereGeometry(1, 8, 6);
    var unitBoxGeometry = new THREE.BoxGeometry(1, 1, 1);

    var hatBrimGeometry = new THREE.CylinderGeometry(0.3, 0.3, 0.025, 18, 1);
    var hatCrownGeometry = new THREE.CylinderGeometry(0.145, 0.16, 0.15, 14, 1);
    var hatBandGeometry = new THREE.CylinderGeometry(
      0.167,
      0.167,
      0.034,
      14,
      1,
      true,
    );

    var scarfRingGeometry = new THREE.TorusGeometry(0.135, 0.043, 7, 14);
    scarfRingGeometry.rotateX(Math.PI / 2);

    var tailGeometry = new THREE.ConeGeometry(0.075, 0.17, 7, 1);
    tailGeometry.translate(0, 0.085, 0);

    var DOWN = new THREE.Vector3(0, -1, 0);
    var UP = new THREE.Vector3(0, 1, 0);

    function addMesh(geometry, material, parent, name) {
      var mesh = new THREE.Mesh(geometry, material);
      mesh.name = name;
      mesh.castShadow = true;
      parent.add(mesh);
      return mesh;
    }

    function addEllipsoid(
      geometry,
      material,
      x,
      y,
      z,
      sx,
      sy,
      sz,
      parent,
      name,
    ) {
      var mesh = addMesh(geometry, material, parent, name);
      mesh.position.set(x, y, z);
      mesh.scale.set(sx, sy, sz);
      return mesh;
    }

    // ---------- 上身：身体、头、翅膀、围巾、尾巴、帽子 ----------
    // upper 的枢轴在鸭子原点，T-006 可直接小幅移动它做身体起伏。
    var upper = new THREE.Group();
    upper.name = "duck-upper";
    group.add(upper);

    addEllipsoid(
      sphereGeometry,
      materials.body,
      0,
      1.14,
      0.22,
      0.23,
      0.19,
      0.27,
      upper,
      "duck-body",
    );

    // 脖子藏在围巾与头部之间，让头身衔接没有硬缝。
    addEllipsoid(
      sphereGeometry,
      materials.body,
      0,
      1.335,
      0.1,
      0.125,
      0.105,
      0.14,
      upper,
      "duck-neck",
    );

    // ---------- 头 ----------
    var head = new THREE.Group();
    head.name = "duck-head";
    head.position.set(0, 1.47, 0.04);
    head.rotation.x = -0.06;
    upper.add(head);

    addEllipsoid(
      sphereGeometry,
      materials.body,
      0,
      0,
      0,
      0.215,
      0.211,
      0.215,
      head,
      "duck-head-ball",
    );

    // 眼睛、高光与腮红（局部坐标以头心为原点）。
    var eyeX = 0.088;
    var eyeY = 0.062;
    var eyeZ = -0.198;
    addEllipsoid(
      smallSphereGeometry,
      materials.eye,
      eyeX,
      eyeY,
      eyeZ,
      0.036,
      0.036,
      0.036,
      head,
      "duck-eye-right",
    );
    addEllipsoid(
      smallSphereGeometry,
      materials.eye,
      -eyeX,
      eyeY,
      eyeZ,
      0.036,
      0.036,
      0.036,
      head,
      "duck-eye-left",
    );
    addEllipsoid(
      smallSphereGeometry,
      materials.eyeShine,
      eyeX - 0.008,
      eyeY + 0.014,
      eyeZ - 0.03,
      0.011,
      0.011,
      0.011,
      head,
      "duck-eye-shine-right",
    );
    addEllipsoid(
      smallSphereGeometry,
      materials.eyeShine,
      -eyeX + 0.008,
      eyeY + 0.014,
      eyeZ - 0.03,
      0.011,
      0.011,
      0.011,
      head,
      "duck-eye-shine-left",
    );

    var blushRight = addEllipsoid(
      smallSphereGeometry,
      materials.blush,
      0.15,
      0.0,
      -0.15,
      0.03,
      0.018,
      0.013,
      head,
      "duck-blush-right",
    );
    blushRight.rotation.y = 0.785;
    var blushLeft = addEllipsoid(
      smallSphereGeometry,
      materials.blush,
      -0.15,
      0.0,
      -0.15,
      0.03,
      0.018,
      0.013,
      head,
      "duck-blush-left",
    );
    blushLeft.rotation.y = -0.785;

    // 扁圆的上喙与更小的下喙，避免尖喙。
    addEllipsoid(
      sphereGeometry,
      materials.beak,
      0,
      -0.035,
      -0.235,
      0.088,
      0.031,
      0.102,
      head,
      "duck-bill-upper",
    );
    addEllipsoid(
      smallSphereGeometry,
      materials.beak,
      0,
      -0.074,
      -0.225,
      0.07,
      0.02,
      0.075,
      head,
      "duck-bill-lower",
    );

    // ---------- 草帽（随头） ----------
    var hat = new THREE.Group();
    hat.name = "duck-hat";
    hat.position.set(0, 0.19, 0.012);
    hat.rotation.x = 0.15;
    head.add(hat);

    addMesh(hatBrimGeometry, materials.hat, hat, "duck-hat-brim").position.y =
      0.0125;
    addMesh(
      hatCrownGeometry,
      materials.hat,
      hat,
      "duck-hat-crown",
    ).position.y = 0.0875;

    var hatRibbon = new THREE.Group();
    hatRibbon.name = "duck-hat-ribbon";
    hat.add(hatRibbon);

    addMesh(
      hatBandGeometry,
      materials.hatRibbon,
      hatRibbon,
      "duck-hat-band",
    ).position.y = 0.04;

    // 帽带后方的小蝴蝶结，让默认后侧视角也有细节。
    var bowLeft = addEllipsoid(
      smallSphereGeometry,
      materials.hatRibbon,
      0.032,
      0.045,
      0.177,
      0.036,
      0.023,
      0.012,
      hatRibbon,
      "duck-hat-bow-left",
    );
    bowLeft.rotation.z = 0.28;
    var bowRight = addEllipsoid(
      smallSphereGeometry,
      materials.hatRibbon,
      -0.032,
      0.045,
      0.177,
      0.036,
      0.023,
      0.012,
      hatRibbon,
      "duck-hat-bow-right",
    );
    bowRight.rotation.z = -0.28;
    addEllipsoid(
      smallSphereGeometry,
      materials.hatRibbon,
      0,
      0.045,
      0.18,
      0.015,
      0.015,
      0.015,
      hatRibbon,
      "duck-hat-bow-knot",
    );

    // 帽带侧面的小花：五片花瓣绕中心排成一面。
    var flowerX = 0.172;
    var flowerY = 0.04;
    var flowerZ = -0.012;
    for (var petal = 0; petal < 5; petal += 1) {
      var petalAngle = (petal / 5) * Math.PI * 2;
      var petalMesh = addEllipsoid(
        smallSphereGeometry,
        materials.flower,
        flowerX,
        flowerY + Math.cos(petalAngle) * 0.026,
        flowerZ + Math.sin(petalAngle) * 0.026,
        0.011,
        0.021,
        0.021,
        hat,
        "duck-hat-flower-petal-" + petal,
      );
      petalMesh.rotation.x = -petalAngle;
    }
    addEllipsoid(
      smallSphereGeometry,
      materials.flowerCenter,
      flowerX + 0.009,
      flowerY,
      flowerZ,
      0.013,
      0.013,
      0.013,
      hat,
      "duck-hat-flower-center",
    );

    // ---------- 围巾 ----------
    var scarf = new THREE.Group();
    scarf.name = "duck-scarf";
    scarf.position.set(0, 1.315, 0.07);
    upper.add(scarf);

    addMesh(scarfRingGeometry, materials.scarf, scarf, "duck-scarf-ring");
    addEllipsoid(
      smallSphereGeometry,
      materials.scarf,
      0,
      -0.04,
      -0.17,
      0.052,
      0.046,
      0.04,
      scarf,
      "duck-scarf-knot",
    );

    // 胸前两小段结片。
    var knotFlapLeft = addMesh(
      unitBoxGeometry,
      materials.scarf,
      scarf,
      "duck-scarf-knot-flap-left",
    );
    knotFlapLeft.position.set(-0.038, -0.115, -0.185);
    knotFlapLeft.scale.set(0.055, 0.1, 0.018);
    knotFlapLeft.rotation.set(0.1, 0, 0.18);
    var knotFlapRight = addMesh(
      unitBoxGeometry,
      materials.scarf,
      scarf,
      "duck-scarf-knot-flap-right",
    );
    knotFlapRight.position.set(0.038, -0.115, -0.185);
    knotFlapRight.scale.set(0.055, 0.1, 0.018);
    knotFlapRight.rotation.set(0.1, 0, -0.18);

    // 身后两条飘带，各三段独立枢轴，供 T-006 做摆动。
    var scarfSegments = [];

    function createScarfTail(side) {
      var segmentLengths = [0.16, 0.15, 0.14];
      var segmentTilts = [0.12, 0.18, 0.26];
      var segmentYaws = [0.22, 0.16, 0.1];
      var segmentWidths = [0.085, 0.075, 0.065];
      var segmentThickness = [0.019, 0.018, 0.017];
      var parent = new THREE.Group();
      parent.name =
        side > 0 ? "duck-scarf-tail-right-root" : "duck-scarf-tail-left-root";
      parent.position.set(side * 0.12, -0.015, 0.14);
      scarf.add(parent);

      var pivotParent = parent;
      for (var i = 0; i < segmentLengths.length; i += 1) {
        var segment = new THREE.Group();
        segment.name =
          "duck-scarf-segment-" + (side > 0 ? "right-" : "left-") + i;
        segment.position.set(
          0,
          0,
          i === 0 ? 0 : segmentLengths[i - 1],
        );
        segment.rotation.x = segmentTilts[i];
        segment.rotation.y = side * segmentYaws[i];
        pivotParent.add(segment);

        var length = segmentLengths[i];
        var strip = addMesh(
          unitBoxGeometry,
          materials.scarf,
          segment,
          segment.name + "-strip",
        );
        strip.position.z = length / 2;
        strip.scale.set(segmentThickness[i], segmentWidths[i], length);
        strip.rotation.z = side * 0.08 * (i + 1);

        // 最后一段加一个圆润的收尾，避免飘带末端过于生硬。
        if (i === segmentLengths.length - 1) {
          addEllipsoid(
            smallSphereGeometry,
            materials.scarf,
            0,
            0,
            length,
            segmentThickness[i] * 0.55,
            segmentWidths[i] * 0.5,
            0.022,
            segment,
            segment.name + "-tip",
          );
        }

        segment.length = length;
        segment.strip = strip;
        scarfSegments.push(segment);
        pivotParent = segment;
      }
    }

    createScarfTail(1);
    createScarfTail(-1);

    // ---------- 尾巴 ----------
    var tail = new THREE.Group();
    tail.name = "duck-tail";
    tail.position.set(0, 1.175, 0.455);
    tail.rotation.x = 0.82;
    upper.add(tail);
    addMesh(tailGeometry, materials.wing, tail, "duck-tail-cone");

    // ---------- 翅膀 ----------
    function createWing(side) {
      var name = side > 0 ? "Right" : "Left";
      var wing = new THREE.Group();
      wing.name = side > 0 ? "duck-wing-right" : "duck-wing-left";
      wing.position.set(side * 0.25, 1.24, 0.12);
      upper.add(wing);

      var tip = new THREE.Vector3(side * 0.225, 1.07, -0.27);
      var shoulder = new THREE.Vector3(side * 0.25, 1.24, 0.12);
      var reach = tip.clone().sub(shoulder);
      var reachLength = reach.length();

      var blade = addMesh(
        sphereGeometry,
        materials.wing,
        wing,
        "duck-wing-" + name.toLowerCase() + "-blade",
      );
      blade.position.copy(reach).multiplyScalar(0.5);
      blade.quaternion.setFromUnitVectors(UP, reach.clone().normalize());
      blade.scale.set(0.05, reachLength * 0.52, 0.098);

      addEllipsoid(
        sphereGeometry,
        materials.body,
        0,
        0,
        0,
        0.062,
        0.075,
        0.06,
        wing,
        "duck-wing-" + name.toLowerCase() + "-shoulder",
      );
      addEllipsoid(
        smallSphereGeometry,
        materials.wing,
        reach.x * 0.95,
        reach.y * 0.95,
        reach.z * 0.95,
        0.048,
        0.04,
        0.06,
        wing,
        "duck-wing-" + name.toLowerCase() + "-tip",
      );

      return wing;
    }

    var wingRight = createWing(1);
    var wingLeft = createWing(-1);

    // ---------- 腿与脚蹼 ----------
    var THIGH_LENGTH = 0.38;
    var SHIN_LENGTH = 0.38;
    var ANKLE_HEIGHT = 0.041;
    var ANKLE_FORWARD = 0.055;

    function createBoneGeometry(radius, totalLength) {
      var geometry = new THREE.CapsuleGeometry(
        radius,
        totalLength - radius * 2,
        4,
        8,
      );
      geometry.translate(0, -totalLength / 2, 0);
      return geometry;
    }

    var thighGeometry = createBoneGeometry(0.037, THIGH_LENGTH);
    var shinGeometry = createBoneGeometry(0.03, SHIN_LENGTH);

    /**
     * 用纯逻辑二骨 IK 解算一条腿，并把结果应用到 THREE 层级。
     * target 为 rider 局部空间中的踝点（rider 位于原点时与世界坐标一致）。
     */
    function applyLegIK(leg, target) {
      var logic = window.DuckLogic;
      if (!logic || typeof logic.solveLeg !== "function") {
        return null;
      }

      var result = logic.solveLeg({
        hip: [leg.hip.x, leg.hip.y, leg.hip.z],
        foot: [target.x, target.y, target.z],
        upper: leg.thighLength,
        lower: leg.shinLength,
      });

      var knee = new THREE.Vector3(
        result.knee[0],
        result.knee[1],
        result.knee[2],
      );
      var footPoint = new THREE.Vector3(
        result.foot[0],
        result.foot[1],
        result.foot[2],
      );

      var thighDirection = knee.clone().sub(leg.hip).normalize();
      leg.upper.quaternion.setFromUnitVectors(DOWN, thighDirection);

      var shinDirection = footPoint.clone().sub(knee).normalize();
      var upperInverse = leg.upper.quaternion.clone().invert();
      var lowerLocal = shinDirection.clone().applyQuaternion(upperInverse);
      leg.lower.quaternion.setFromUnitVectors(DOWN, lowerLocal);

      // 脚蹼保持水平，只做轻微外八。
      var totalRotation = leg.upper.quaternion
        .clone()
        .multiply(leg.lower.quaternion);
      var desired = new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, -leg.side * 0.12, 0, "XYZ"),
      );
      leg.foot.quaternion.copy(totalRotation.invert().multiply(desired));

      leg.knee.copy(knee);
      leg.ankle.copy(footPoint);
      leg.reachable = result.reachable;
      return result;
    }

    function createLeg(side, pedal) {
      var name = side > 0 ? "duck-leg-right" : "duck-leg-left";
      var hip = new THREE.Vector3(side * 0.12, 1.0, 0.26);
      var legGroup = new THREE.Group();
      legGroup.name = name;
      legGroup.position.copy(hip);
      group.add(legGroup);

      var upperLeg = new THREE.Group();
      upperLeg.name = name + "-upper";
      legGroup.add(upperLeg);
      addMesh(thighGeometry, materials.beak, upperLeg, name + "-thigh");

      var lowerLeg = new THREE.Group();
      lowerLeg.name = name + "-lower";
      lowerLeg.position.y = -THIGH_LENGTH;
      upperLeg.add(lowerLeg);
      addMesh(shinGeometry, materials.beak, lowerLeg, name + "-shin");

      var foot = new THREE.Group();
      foot.name = name + "-foot";
      foot.position.y = -SHIN_LENGTH;
      lowerLeg.add(foot);

      addEllipsoid(
        sphereGeometry,
        materials.beak,
        0,
        -0.006,
        0.012,
        0.043,
        0.024,
        0.046,
        foot,
        name + "-heel",
      );
      addEllipsoid(
        sphereGeometry,
        materials.beak,
        0,
        -0.01,
        -0.075,
        0.033,
        0.016,
        0.072,
        foot,
        name + "-toe-middle",
      );
      var toeInner = addEllipsoid(
        sphereGeometry,
        materials.beak,
        -0.038,
        -0.01,
        -0.055,
        0.029,
        0.014,
        0.06,
        foot,
        name + "-toe-inner",
      );
      toeInner.rotation.y = 0.5;
      var toeOuter = addEllipsoid(
        sphereGeometry,
        materials.beak,
        0.038,
        -0.01,
        -0.055,
        0.029,
        0.014,
        0.06,
        foot,
        name + "-toe-outer",
      );
      toeOuter.rotation.y = -0.5;

      var pedalPosition = new THREE.Vector3(
        side * 0.155,
        side > 0 ? 0.26 : 0.46,
        side > 0 ? 0 : 0.2,
      );
      if (pedal) {
        pedal.getWorldPosition(pedalPosition);
      }
      var target = new THREE.Vector3(
        pedalPosition.x,
        pedalPosition.y + ANKLE_HEIGHT,
        pedalPosition.z + ANKLE_FORWARD,
      );

      var leg = {
        group: legGroup,
        side: side,
        hip: hip,
        knee: new THREE.Vector3(),
        ankle: new THREE.Vector3(),
        thighLength: THIGH_LENGTH,
        shinLength: SHIN_LENGTH,
        upper: upperLeg,
        lower: lowerLeg,
        foot: foot,
        ankleOffset: new THREE.Vector3(0, ANKLE_HEIGHT, ANKLE_FORWARD),
        pedal: pedal || null,
      };

      applyLegIK(leg, target);
      return leg;
    }

    if (bike && bike.group && bike.group.updateMatrixWorld) {
      bike.group.updateMatrixWorld(true);
    }
    var legRight = createLeg(1, bike && bike.pedalRight);
    var legLeft = createLeg(-1, bike && bike.pedalLeft);

    // 腿部 IK 只操作 Group；合并各父级内的静态网格不会影响后续动画。
    mergeRigidSiblings(group);

    return {
      group: group,
      upper: upper,
      head: head,
      wingLeft: wingLeft,
      wingRight: wingRight,
      legLeft: legLeft,
      legRight: legRight,
      scarf: scarf,
      scarfSegments: scarfSegments,
      hat: hat,
      hatRibbon: hatRibbon,
      tail: tail,
      materials: materials,
      applyLegIK: applyLegIK,
    };
  }

  /**
   * 骑行者系统：砖红色自行车 + 坐在坐垫上的小鸭。
   * @param {THREE.Scene} scene
   */
  function createRider(scene) {
    var group = new THREE.Group();
    group.name = "rider";
    scene.add(group);

    var bike = createBike();
    group.add(bike.group);

    var duck = createDuck(bike);
    group.add(duck.group);

    // 记录静态基准姿态，逐帧在此基础上叠加小幅动画。
    var baseUpperY = duck.upper.position.y;
    var baseHeadY = duck.head.position.y;
    var baseHatRibbon = {
      x: duck.hatRibbon.rotation.x,
      y: duck.hatRibbon.rotation.y,
      z: duck.hatRibbon.rotation.z,
    };
    var baseTail = {
      x: duck.tail.rotation.x,
      z: duck.tail.rotation.z,
    };
    var baseWingLeftZ = duck.wingLeft.rotation.z;
    var baseWingRightZ = duck.wingRight.rotation.z;
    var scarfBases = duck.scarfSegments.map(function (segment) {
      return {
        x: segment.rotation.x,
        y: segment.rotation.y,
      };
    });

    var pedalWorld = new THREE.Vector3();
    var legTarget = new THREE.Vector3();

    function poseLegFromPedal(leg, pedal) {
      pedal.getWorldPosition(pedalWorld);
      // rider 组位于原点，世界坐标即 rider 局部坐标。
      legTarget.copy(pedalWorld).add(leg.ankleOffset);
      duck.applyLegIK(leg, legTarget);
    }

    var rider = {
      group: group,
      bike: bike,
      duck: duck,
      distance: 0,
      quality: "high",
      reducedMotion: false,
      update: function (dt, speed) {
        var logic = window.DuckLogic;
        if (!logic) return;

        var step =
          typeof dt === "number" && isFinite(dt) && dt > 0 ? dt : 0;
        var velocity =
          typeof speed === "number" && isFinite(speed) ? speed : 0;

        rider.distance = logic.advanceDistance(
          rider.distance,
          velocity,
          step,
        );

        var wheel = logic.wheelAngle(rider.distance, bike.wheelRadius);
        var pedal = logic.pedalAngle(wheel, 1.6);

        bike.wheelFront.rotation.x = -wheel;
        bike.wheelRear.rotation.x = -wheel;
        bike.crank.rotation.x = -pedal;
        // 踏板反向自转，保持踏面水平，脚蹼才能稳定贴住顶面。
        bike.pedalLeft.rotation.x = pedal;
        bike.pedalRight.rotation.x = pedal;

        // 先更新曲柄矩阵，再读取踏板世界坐标作为脚部目标。
        bike.group.updateMatrixWorld(true);

        poseLegFromPedal(duck.legLeft, bike.pedalLeft);
        poseLegFromPedal(duck.legRight, bike.pedalRight);

        // 身体起伏与头部轻微反向补偿。
        var bob = Math.sin(pedal * 2) * 0.012;
        duck.upper.position.y = baseUpperY + bob;
        duck.head.position.y = baseHeadY - bob * 0.6;

        var motion = rider.reducedMotion ? 0.5 : 1;
        var flutter = pedal * 1.5;

        for (var i = 0; i < duck.scarfSegments.length; i += 1) {
          var segment = duck.scarfSegments[i];
          var base = scarfBases[i];
          var layer = i % 3;
          var sidePhase = i < 3 ? 0 : 1.35;
          var phase = flutter + layer * 0.85 + sidePhase;
          segment.rotation.x =
            base.x + Math.sin(phase) * (0.04 + layer * 0.012) * motion;
          segment.rotation.y =
            base.y + Math.cos(phase * 0.8 + layer) * 0.03 * motion;
        }

        duck.hatRibbon.rotation.x =
          baseHatRibbon.x + Math.sin(pedal * 2.1 + 0.7) * 0.012 * motion;
        duck.hatRibbon.rotation.z =
          baseHatRibbon.z + Math.cos(pedal * 1.7) * 0.016 * motion;

        duck.tail.rotation.x =
          baseTail.x + Math.sin(pedal * 2 + 1.1) * 0.035 * motion;
        duck.tail.rotation.z =
          baseTail.z + Math.cos(pedal * 1.3) * 0.02 * motion;

        var wingSway = Math.sin(pedal * 2 + 0.4) * 0.012 * motion;
        duck.wingLeft.rotation.z = baseWingLeftZ + wingSway;
        duck.wingRight.rotation.z = baseWingRightZ - wingSway;
      },
      setQuality: function (level) {
        rider.quality = level;
      },
      setReducedMotion: function (flag) {
        rider.reducedMotion = !!flag;
      },
      dispose: function () {
        scene.remove(group);

        var geometries = [];
        var materials = [];
        group.traverse(function (object) {
          if (!object.isMesh) return;
          if (geometries.indexOf(object.geometry) === -1) {
            geometries.push(object.geometry);
          }
          if (materials.indexOf(object.material) === -1) {
            materials.push(object.material);
          }
        });

        geometries.forEach(function (geometry) {
          geometry.dispose();
        });
        materials.forEach(function (material) {
          material.dispose();
        });
      },
    };

    return rider;
  }

  // ================= 相机系统 =================

  /**
   * 围绕骑行者目标点旋转的相机控制器。
   * 负责拖拽、缩放、预设过渡与空闲回位；不直接触碰 DOM。
   * @param {THREE.PerspectiveCamera} camera
   */
  function createCameraRig(camera) {
    var logic = window.DuckLogic;
    if (!logic || typeof logic.pointOnOrbit !== "function") {
      throw new Error("createCameraRig 需要 window.DuckLogic");
    }

    var TARGET = [
      CONFIG.camera.target[0],
      CONFIG.camera.target[1],
      CONFIG.camera.target[2],
    ];
    // 视线目标比环绕中心略高，让鸭子整体落到画面偏下，前方天空与道路更开阔。
    // 只影响 lookAt，不改变 pointOnOrbit 的环绕中心与任何预设姿态。
    var AIM_Y = TARGET[1] + CONFIG.camera.aimOffsetY;
    var PRESET_TRANSITION_DURATION = 0.9;
    var RETURN_TRANSITION_DURATION = 1.2;
    var TRANSITION_LAMBDA = 6;
    var IDLE_RETURN_DELAY = 4;
    var DRAG_IDLE_GRACE = 0.2;
    var DRAG_YAW_SPEED = 0.005;
    var DRAG_PITCH_SPEED = 0.0035;
    var ZOOM_SPEED = 0.0015;

    var transition = {
      active: false,
      pose: null,
      preset: null,
      duration: PRESET_TRANSITION_DURATION,
    };

    var rig = {
      pose: logic.clampCameraPose(logic.presetPose("follow")),
      preset: "follow",
      mode: "idle",
      idleTime: 0,
      transitionTime: 0,
      transitionDuration: PRESET_TRANSITION_DURATION,
      reducedMotion: false,
    };
    var reducedMotion = false;

    /** 用当前姿态更新相机位置与朝向；相机 up 保持 Three.js 默认值。 */
    function applyPose() {
      var safe = logic.clampCameraPose(rig.pose);
      var point = logic.pointOnOrbit(safe, TARGET);
      camera.position.set(point[0], point[1], point[2]);
      camera.lookAt(TARGET[0], AIM_Y, TARGET[2]);
    }

    function isNumber(value) {
      return typeof value === "number" && isFinite(value);
    }

    /** 开始一次平滑过渡；yaw 走最短弧，避免绕过整圈。 */
    function beginTransition(targetPose, targetPreset, duration) {
      var destination = logic.clampCameraPose(targetPose);

      transition.active = true;
      transition.pose = {
        yaw:
          rig.pose.yaw +
          logic.shortestAngleDelta(rig.pose.yaw, destination.yaw),
        pitch: destination.pitch,
        distance: destination.distance,
      };
      transition.preset = targetPreset;
      transition.duration = duration;

      rig.transitionTime = 0;
      rig.transitionDuration = duration;
      rig.idleTime = 0;
      rig.mode = "transition";
    }

    /** 用户拖拽：水平环绕、垂直抬升；立即打断过渡并进入手动模式。 */
    function drag(dx, dy) {
      if (!isNumber(dx) || !isNumber(dy)) return;

      rig.pose.yaw = logic.normalizeYaw(
        rig.pose.yaw - dx * DRAG_YAW_SPEED,
      );
      rig.pose.pitch += dy * DRAG_PITCH_SPEED;
      rig.pose = logic.clampCameraPose(rig.pose);

      rig.preset = null;
      rig.mode = "dragging";
      rig.idleTime = 0;
      transition.active = false;
      rig.transitionTime = 0;
      applyPose();
    }

    /** 滚轮或双指捏合缩放；同样视为手动操作。 */
    function zoom(delta) {
      if (!isNumber(delta)) return;

      rig.pose.distance *= Math.exp(delta * ZOOM_SPEED);
      rig.pose = logic.clampCameraPose(rig.pose);

      rig.preset = null;
      rig.mode = "dragging";
      rig.idleTime = 0;
      transition.active = false;
      rig.transitionTime = 0;
      applyPose();
    }

    /** 切换到指定预设；未知名称回退到 follow。 */
    function setPreset(name) {
      var key =
        name === "side" || name === "front" || name === "follow"
          ? name
          : "follow";

      beginTransition(
        logic.presetPose(key),
        key,
        PRESET_TRANSITION_DURATION,
      );
      rig.preset = key;
      applyPose();
    }

    /**
     * 推进相机状态。过渡中按最短弧平滑；空闲 4 秒后回到 follow。
     * 暂停时仍可调用，dt 为 0 时只重算相机位置。
     */
    function update(dt) {
      var step = logic.clampDt(dt);

      if (transition.active) {
        rig.transitionTime += step;

        rig.pose.yaw = logic.approach(
          rig.pose.yaw,
          transition.pose.yaw,
          TRANSITION_LAMBDA,
          step,
        );
        rig.pose.pitch = logic.approach(
          rig.pose.pitch,
          transition.pose.pitch,
          TRANSITION_LAMBDA,
          step,
        );
        rig.pose.distance = logic.approach(
          rig.pose.distance,
          transition.pose.distance,
          TRANSITION_LAMBDA,
          step,
        );

        if (rig.transitionTime >= transition.duration) {
          rig.pose = logic.clampCameraPose(transition.pose);
          rig.preset = transition.preset;
          rig.mode = "idle";
          rig.idleTime = 0;
          transition.active = false;
          rig.transitionTime = 0;
          rig.transitionDuration = PRESET_TRANSITION_DURATION;
        }

        applyPose();
        return;
      }

      rig.idleTime += step;
      if (rig.mode === "dragging" && rig.idleTime > DRAG_IDLE_GRACE) {
        rig.mode = "idle";
      }

      if (
        !reducedMotion &&
        rig.idleTime >= IDLE_RETURN_DELAY &&
        rig.preset !== "follow"
      ) {
        // 预设与自由视角都是临时的；空闲后柔和回到 follow。
        // 减少动态模式下关闭该自动回位，视角停在用户最后的位置。
        beginTransition(
          logic.presetPose("follow"),
          "follow",
          RETURN_TRANSITION_DURATION,
        );
        rig.preset = null;
      }

      applyPose();
    }

    applyPose();

    rig.drag = drag;
    rig.zoom = zoom;
    rig.setPreset = setPreset;
    rig.update = update;
    rig.target = TARGET;
    rig.setReducedMotion = function (flag) {
      reducedMotion = !!flag;
      rig.reducedMotion = reducedMotion;
    };

    return rig;
  }

  // ================= 舞台接口 =================

  /**
   * 创建 3D 舞台。
   * @param {{canvas: HTMLCanvasElement}} options
   * @returns {{scene: THREE.Scene, camera: THREE.PerspectiveCamera,
   *   renderer: THREE.WebGLRenderer, resize: Function,
   *   render: Function, dispose: Function, world: Object,
   *   rider: Object, cameraRig: Object}}
   */
  function createStage(options) {
    var canvas = options && options.canvas;
    if (!canvas) {
      throw new Error("createStage 需要一个 canvas");
    }

    var renderer = new THREE.WebGLRenderer({
      canvas: canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = CONFIG.renderer.exposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(CONFIG.fog.color, 1);

    var scene = new THREE.Scene();
    scene.fog = new THREE.Fog(CONFIG.fog.color, CONFIG.fog.near, CONFIG.fog.far);

    var camera = new THREE.PerspectiveCamera(
      CONFIG.camera.fov,
      1,
      CONFIG.camera.near,
      CONFIG.camera.far,
    );

    // 相机围绕骑行者目标点旋转；cameraRig 负责预设、拖拽、缩放与回位。
    var cameraRig = createCameraRig(camera);
    scene.userData.camera = camera;

    // 场景分区搭建：天空 → 太阳 → 地面 → 道路 → 光照 → 远景 → 路旁道具池。
    addSky(scene);
    var sun = addSun(scene);
    addGround(scene);
    var road = addRoad(scene, renderer);
    var lights = addLights(scene);
    var atmosphere = addAtmosphere(scene, { road: road });

    var world = createWorld(scene);
    var rider = createRider(scene);
    var qualityLevel = 0;
    var pixelRatioCap = CONFIG.renderer.maxPixelRatio;

    function resize() {
      var width = Math.max(1, window.innerWidth);
      var height = Math.max(1, window.innerHeight);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(
        Math.min(window.devicePixelRatio || 1, pixelRatioCap),
      );
      renderer.setSize(width, height, false);
    }

    function render() {
      // 太阳是 billboard，相机环视时每帧正对相机；这不是时间推进，
      // 因此暂停时也可以安全更新朝向。
      if (sun) sun.faceCamera(camera);
      renderer.render(scene, camera);
    }

    function dispose() {
      var textures = [];

      atmosphere.dispose();
      world.dispose();
      rider.dispose();

      scene.traverse(function (object) {
        if (object.geometry) {
          object.geometry.dispose();
        }
        if (!object.material) return;

        var materials = Array.isArray(object.material)
          ? object.material
          : [object.material];

        materials.forEach(function (material) {
          ["map", "normalMap", "roughnessMap", "metalnessMap"].forEach(
            function (key) {
              var texture = material[key];
              if (texture && textures.indexOf(texture) === -1) {
                textures.push(texture);
              }
            },
          );
          material.dispose();
        });
      });

      textures.forEach(function (texture) {
        texture.dispose();
      });
      renderer.dispose();
    }

    /**
     * 应用三档画质。只降不升；重复调用同一档位幂等。
     * 阴影、像素比、雾距、花粉、云组与树/花实例数都按档位切换，
     * 角色、道路与远山几何保持不变。
     */
    function applyQuality(level) {
      var target = normalizeQualityLevel(level);
      if (target < qualityLevel) target = qualityLevel;
      qualityLevel = target;

      var shadowSize = CONFIG.quality.shadowMapSize[qualityLevel];
      var shadow = lights.sun.shadow;
      if (shadowSize > 0) {
        renderer.shadowMap.enabled = true;
        lights.sun.castShadow = true;
        if (
          shadow.mapSize.x !== shadowSize ||
          shadow.mapSize.y !== shadowSize
        ) {
          // 尺寸变化后释放旧 shadow map，让渲染器按新尺寸重建。
          if (shadow.map) {
            shadow.map.dispose();
            shadow.map = null;
          }
          shadow.mapSize.set(shadowSize, shadowSize);
          shadow.needsUpdate = true;
        }
      } else {
        renderer.shadowMap.enabled = false;
        lights.sun.castShadow = false;
        if (shadow.map) {
          shadow.map.dispose();
          shadow.map = null;
        }
      }

      pixelRatioCap = CONFIG.quality.pixelRatio[qualityLevel];
      resize();

      scene.fog.far = CONFIG.quality.fogFar[qualityLevel];

      world.setQuality(qualityLevel);
      rider.setQuality(qualityLevel);
      atmosphere.setQuality(qualityLevel);
    }

    /**
     * 显式重置到指定画质档位（壁纸模式恢复固定 L0）。
     * 与 setQuality 的“只降不升”不同：先清空各子模块的内部档位，
     * 再重新应用，因此可以从 L1/L2 回到 L0。
     */
    function resetQuality(level) {
      qualityLevel = 0;
      world.resetQuality(0);
      atmosphere.resetQuality(0);
      rider.setQuality(0);
      applyQuality(level);
    }

    applyQuality(0);

    return {
      scene: scene,
      camera: camera,
      renderer: renderer,
      resize: resize,
      render: render,
      dispose: dispose,
      world: world,
      rider: rider,
      cameraRig: cameraRig,
      atmosphere: atmosphere,
      // T-012 的画质/减少动态入口；也可以分别调用 world / rider / atmosphere。
      setQuality: function (level) {
        applyQuality(level);
      },
      resetQuality: resetQuality,
      setReducedMotion: function (flag) {
        var value = !!flag;
        world.setReducedMotion(value);
        rider.setReducedMotion(value);
        atmosphere.setReducedMotion(value);
        if (cameraRig.setReducedMotion) {
          cameraRig.setReducedMotion(value);
        }
      },
    };
  }

  window.DuckScene = {
    createStage: createStage,
  };
})();
