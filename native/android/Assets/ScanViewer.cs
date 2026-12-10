using System;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.Rendering;
using UnityEngine.UI;

namespace Daleme
{
    public sealed class ScanViewer : MonoBehaviour
    {
        [SerializeField] private GameObject scanPrefab;
        [SerializeField] private Material skin;
        [SerializeField] private Font font;
        [SerializeField] private TextAsset scanLicense;
        [SerializeField] private TextAsset fontLicense;

        private static readonly Color Ink = new Color32(241, 240, 233, 255);
        private static readonly Color Muted = new Color32(164, 176, 174, 255);
        private static readonly Color Background = new Color32(20, 26, 28, 255);
        private static readonly Color Panel = new Color32(32, 41, 43, 255);
        private static readonly Color Accent = new Color32(179, 214, 198, 255);
        private static readonly string[] CameraNames = { "全脸", "侧面", "近景" };
        private static readonly string[] LightNames = { "棚拍", "日光" };
        private static readonly string[] QualityNames = { "均衡", "细节" };

        private Camera portraitCamera;
        private Transform pivot;
        private Light mainLight;
        private Light fillLight;
        private Canvas canvas;
        private RectTransform safeRoot;
        private RawImage stage;
        private Text stats;
        private GameObject licenseOverlay;
        private RenderTexture target;
        private Rect lastSafeArea;
        private Vector2Int lastScreen;
        private Vector2 pointer;
        private bool dragging;
        private float lastPinch;
        private float yaw = -12;
        private float pitch;
        private float distanceFactor = 1;
        private float cameraTarget;
        private float offsetY;
        private Bounds fittedBounds;
        private int qualityChoice;
        private readonly float[] frameTimes = new float[120];
        private readonly float[] sortedTimes = new float[120];
        private int frameCursor;
        private int frameCount;
        private float lastStatsAt;

        public void SetAssets(GameObject mesh, Material material, Font typeface, TextAsset scanNotice, TextAsset fontNotice)
        {
            scanPrefab = mesh;
            skin = material;
            font = typeface;
            scanLicense = scanNotice;
            fontLicense = fontNotice;
        }

        private void Start()
        {
            if (!scanPrefab || !skin || !font) throw new InvalidOperationException("Missing scan, skin or font.");
            Application.targetFrameRate = 30;
            QualitySettings.vSyncCount = 0;
            QualitySettings.pixelLightCount = 2;
            QualitySettings.shadowDistance = 5;
            QualitySettings.shadowCascades = 1;
            QualitySettings.shadowResolution = ShadowResolution.Medium;
            BuildPortrait();
            BuildUi();
            SetLighting(0);
            SelectCamera(0);
            UpdateLayout();
            Debug.Log("Daleme native scan ready. " + SystemInfo.graphicsDeviceName + " / " + SystemInfo.graphicsDeviceType);
        }

        private void BuildPortrait()
        {
            pivot = new GameObject("Portrait pivot").transform;
            pivot.SetParent(transform, false);
            var actor = Instantiate(scanPrefab, pivot);
            actor.name = "Infinite Scan";
            actor.transform.localRotation = Quaternion.Euler(0, 180, 0) * actor.transform.localRotation;
            var renderers = actor.GetComponentsInChildren<Renderer>();
            var bounds = renderers[0].bounds;
            foreach (var renderer in renderers)
            {
                bounds.Encapsulate(renderer.bounds);
                renderer.sharedMaterial = skin;
            }
            float scale = 1f / bounds.size.y;
            actor.transform.localScale *= scale;
            actor.transform.position -= bounds.center * scale;
            fittedBounds = new Bounds(Vector3.zero, bounds.size * scale);
            var cameraObject = new GameObject("Portrait camera");
            cameraObject.transform.SetParent(transform, false);
            portraitCamera = cameraObject.AddComponent<Camera>();
            portraitCamera.fieldOfView = 31;
            portraitCamera.nearClipPlane = 0.05f;
            portraitCamera.farClipPlane = 12;
            portraitCamera.allowHDR = false;
            portraitCamera.renderingPath = RenderingPath.Forward;
            portraitCamera.clearFlags = CameraClearFlags.SolidColor;
            portraitCamera.backgroundColor = new Color32(43, 56, 58, 255);
            mainLight = MakeLight("Portrait key", new Vector3(36, -35, 0));
            mainLight.shadows = LightShadows.Soft;
            mainLight.shadowStrength = 0.43f;
            mainLight.shadowBias = 0.13f;
            mainLight.shadowNormalBias = 0.18f;
            fillLight = MakeLight("Portrait fill", new Vector3(16, 38, 0));
            RenderSettings.ambientMode = AmbientMode.Trilight;
        }

        private Light MakeLight(string name, Vector3 rotation)
        {
            var light = new GameObject(name).AddComponent<Light>();
            light.transform.SetParent(transform, false);
            light.transform.rotation = Quaternion.Euler(rotation);
            light.type = LightType.Directional;
            light.renderMode = LightRenderMode.ForcePixel;
            return light;
        }

        private void BuildUi()
        {
            var root = new GameObject("Portrait interface", typeof(RectTransform), typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
            root.transform.SetParent(transform, false);
            canvas = root.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            var scaler = root.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(420, 860);
            scaler.matchWidthOrHeight = 0.25f;
            var backdrop = Rect("Screen background", root.transform);
            Stretch(backdrop, Vector2.zero, Vector2.one, Vector2.zero, Vector2.zero);
            backdrop.gameObject.AddComponent<Image>().color = Background;

            safeRoot = Rect("Safe area", root.transform);
            var column = safeRoot.gameObject.AddComponent<VerticalLayoutGroup>();
            column.padding = new RectOffset(18, 18, 14, 14);
            column.spacing = 10;
            column.childControlWidth = true;
            column.childControlHeight = true;
            column.childForceExpandHeight = false;
            var header = Rect("Header", safeRoot);
            header.gameObject.AddComponent<LayoutElement>().preferredHeight = 65;
            var title = Label(header, "3D 人脸预览", 28, Ink, TextAnchor.UpperLeft);
            Stretch(title.rectTransform, new Vector2(0, 0.44f), Vector2.one, Vector2.zero, Vector2.zero);
            var subtitle = Label(header, "搭了么 · 真人扫描", 13, Muted, TextAnchor.LowerLeft);
            Stretch(subtitle.rectTransform, Vector2.zero, new Vector2(1, 0.37f), Vector2.zero, Vector2.zero);

            var stageRect = Rect("Interactive 3D", safeRoot);
            var viewportLayout = stageRect.gameObject.AddComponent<LayoutElement>();
            viewportLayout.flexibleHeight = 1;
            viewportLayout.minHeight = 210;
            stage = stageRect.gameObject.AddComponent<RawImage>();
            stage.color = Color.white;
            var hint = Label(stageRect, "拖动旋转 · 双指缩放", 12, Ink, TextAnchor.LowerLeft);
            hint.raycastTarget = false;
            Stretch(hint.rectTransform, Vector2.zero, Vector2.one, new Vector2(12, 12), new Vector2(-12, -12));
            stats = Label(stageRect, "采样中", 12, Ink, TextAnchor.UpperRight);
            stats.raycastTarget = false;
            Stretch(stats.rectTransform, Vector2.zero, Vector2.one, new Vector2(12, 12), new Vector2(-12, -12));

            var tray = Rect("Controls", safeRoot);
            tray.gameObject.AddComponent<LayoutElement>().preferredHeight = 156;
            var rows = tray.gameObject.AddComponent<VerticalLayoutGroup>();
            rows.spacing = 5;
            rows.childControlWidth = true;
            rows.childControlHeight = true;
            rows.childForceExpandHeight = true;
            BuildRow(tray, "镜头", CameraNames, SelectCamera);
            BuildRow(tray, "灯光", LightNames, SetLighting);
            BuildRow(tray, "性能", QualityNames, SetQuality);
            var credit = BuildButton(tray, "素材与授权", false);
            credit.onClick.AddListener(ShowLicense);
            var inputSystem = new GameObject("Touch input", typeof(EventSystem), typeof(StandaloneInputModule));
            inputSystem.transform.SetParent(transform, false);
        }

        private void BuildRow(Transform parent, string caption, string[] options, Action<int> apply)
        {
            var row = Rect(caption, parent);
            var layout = row.gameObject.AddComponent<HorizontalLayoutGroup>();
            layout.spacing = 5;
            layout.childControlWidth = true;
            layout.childControlHeight = true;
            var name = Label(row, caption, 13, Muted, TextAnchor.MiddleLeft);
            name.gameObject.AddComponent<LayoutElement>().preferredWidth = 44;
            var buttons = new Button[options.Length];
            for (int index = 0; index < options.Length; index++)
            {
                int choice = index;
                var button = BuildButton(row, options[index], index == 0);
                buttons[index] = button;
                button.onClick.AddListener(() =>
                {
                    for (int i = 0; i < buttons.Length; i++) PaintButton(buttons[i], i == choice);
                    apply(choice);
                });
            }
        }

        private Button BuildButton(Transform parent, string title, bool selected)
        {
            var rect = Rect(title, parent);
            rect.gameObject.AddComponent<Image>();
            var button = rect.gameObject.AddComponent<Button>();
            button.transition = Selectable.Transition.None;
            var text = Label(rect, title, 13, Ink, TextAnchor.MiddleCenter);
            text.raycastTarget = false;
            Stretch(text.rectTransform, Vector2.zero, Vector2.one, Vector2.zero, Vector2.zero);
            PaintButton(button, selected);
            return button;
        }

        private static void PaintButton(Button button, bool selected)
        {
            button.GetComponent<Image>().color = selected ? Accent : Panel;
            button.GetComponentInChildren<Text>().color = selected ? Background : Ink;
        }

        private void SelectCamera(int choice)
        {
            yaw = choice == 1 ? 53 : -12;
            pitch = 0;
            distanceFactor = choice == 2 ? 0.71f : 1;
            offsetY = choice == 2 ? 0.13f : 0.025f;
            RefreshCamera();
        }

        private void SetLighting(int choice)
        {
            bool daylight = choice == 1;
            mainLight.color = daylight ? new Color(0.92f, 0.97f, 1) : new Color(1, 0.89f, 0.82f);
            mainLight.intensity = daylight ? 1.14f : 1.27f;
            fillLight.color = daylight ? new Color(1, 0.92f, 0.83f) : new Color(0.81f, 0.88f, 1);
            fillLight.intensity = daylight ? 0.43f : 0.30f;
            RenderSettings.ambientSkyColor = new Color(0.36f, 0.40f, 0.42f);
            RenderSettings.ambientEquatorColor = new Color(0.28f, 0.29f, 0.29f);
            RenderSettings.ambientGroundColor = new Color(0.15f, 0.15f, 0.16f);
            portraitCamera.backgroundColor = daylight ? new Color32(98, 112, 116, 255) : new Color32(43, 56, 58, 255);
        }

        private void SetQuality(int choice)
        {
            qualityChoice = choice;
            QualitySettings.shadowResolution = choice == 1 ? ShadowResolution.High : ShadowResolution.Medium;
            RebuildTarget();
            frameCount = 0;
            frameCursor = 0;
        }

        private void RefreshCamera()
        {
            if (!portraitCamera || !pivot) return;
            pivot.localRotation = Quaternion.Euler(pitch, yaw, 0);
            float halfAngle = Mathf.Tan(portraitCamera.fieldOfView * 0.5f * Mathf.Deg2Rad);
            float vertical = (fittedBounds.size.y * 0.52f) / halfAngle;
            float horizontal = (fittedBounds.size.x * 0.57f) / (halfAngle * portraitCamera.aspect);
            cameraTarget = Mathf.Max(vertical, horizontal) + fittedBounds.size.z * 0.16f;
            portraitCamera.transform.position = new Vector3(0, offsetY, -cameraTarget * distanceFactor);
            portraitCamera.transform.rotation = Quaternion.identity;
        }

        private void UpdateLayout()
        {
            var screen = new Vector2Int(Screen.width, Screen.height);
            var area = Screen.safeArea;
            if (lastScreen == screen && lastSafeArea == area) return;
            lastScreen = screen;
            lastSafeArea = area;
            var dimensions = new Vector2(screen.x, screen.y);
            Stretch(safeRoot, area.min / dimensions, area.max / dimensions, Vector2.zero, Vector2.zero);
            Canvas.ForceUpdateCanvases();
            RebuildTarget();
        }

        private void RebuildTarget()
        {
            var size = stage.rectTransform.rect.size * canvas.scaleFactor;
            if (size.x < 2 || size.y < 2) return;
            float scale = qualityChoice == 1 ? 1 : 0.78f;
            scale = Mathf.Min(scale, 1280 / Mathf.Max(size.x, size.y));
            int width = Mathf.Max(16, Mathf.RoundToInt(size.x * scale));
            int height = Mathf.Max(16, Mathf.RoundToInt(size.y * scale));
            if (target && target.width == width && target.height == height) return;
            var previous = target;
            target = new RenderTexture(width, height, 24, RenderTextureFormat.ARGB32)
            {
                antiAliasing = 2,
                filterMode = FilterMode.Bilinear,
                name = "Native portrait viewport",
            };
            target.Create();
            portraitCamera.targetTexture = target;
            portraitCamera.aspect = (float)width / height;
            stage.texture = target;
            if (previous) ReleaseTarget(previous);
            RefreshCamera();
        }

        private static void ReleaseTarget(RenderTexture texture)
        {
            texture.Release();
            Destroy(texture);
        }

        private bool InStage(Vector2 position) =>
            RectTransformUtility.RectangleContainsScreenPoint(stage.rectTransform, position);

        private void Update()
        {
            if (!stage) return;
            UpdateLayout();
            if (!licenseOverlay || !licenseOverlay.activeSelf) ObserveInput();
            MeasureFrames();
        }

        private void ObserveInput()
        {
            if (Input.touchCount >= 2)
            {
                var first = Input.GetTouch(0).position;
                var second = Input.GetTouch(1).position;
                float gap = Vector2.Distance(first, second);
                if (lastPinch > 0 && gap > 5 && InStage(first) && InStage(second)) Zoom(lastPinch / gap);
                lastPinch = gap;
                dragging = false;
                return;
            }
            lastPinch = 0;
            if (Input.touchCount == 1)
            {
                var touch = Input.GetTouch(0);
                if (touch.phase == TouchPhase.Began) BeginDrag(touch.position);
                if (touch.phase == TouchPhase.Moved) Drag(touch.position);
                if (touch.phase == TouchPhase.Ended || touch.phase == TouchPhase.Canceled) dragging = false;
                return;
            }
            if (Input.GetMouseButtonDown(0)) BeginDrag(Input.mousePosition);
            if (Input.GetMouseButton(0)) Drag(Input.mousePosition);
            if (Input.GetMouseButtonUp(0)) dragging = false;
            float scroll = Input.mouseScrollDelta.y;
            if (scroll != 0 && InStage(Input.mousePosition)) Zoom(Mathf.Pow(0.89f, scroll));
        }

        private void BeginDrag(Vector2 position)
        {
            dragging = InStage(position);
            pointer = position;
        }

        private void Drag(Vector2 position)
        {
            if (!dragging) return;
            var delta = (position - pointer) / Mathf.Max(1, canvas.scaleFactor);
            pointer = position;
            yaw = Mathf.Repeat(yaw - delta.x * 0.42f + 180, 360) - 180;
            pitch = Mathf.Clamp(pitch + delta.y * 0.26f, -30, 30);
            RefreshCamera();
        }

        private void Zoom(float scale)
        {
            distanceFactor = Mathf.Clamp(distanceFactor * scale, 0.59f, 1.45f);
            RefreshCamera();
        }

        private void MeasureFrames()
        {
            float interval = Time.unscaledDeltaTime;
            if (interval > 0 && interval < 0.25f)
            {
                frameTimes[frameCursor] = interval;
                frameCursor = (frameCursor + 1) % frameTimes.Length;
                frameCount = Mathf.Min(frameCount + 1, frameTimes.Length);
            }
            if (frameCount < 10 || Time.unscaledTime - lastStatsAt < 1) return;
            lastStatsAt = Time.unscaledTime;
            float total = 0;
            for (int i = 0; i < frameCount; i++) total += frameTimes[i];
            Array.Copy(frameTimes, sortedTimes, frameCount);
            Array.Sort(sortedTimes, 0, frameCount);
            int p95 = Mathf.CeilToInt(frameCount * 0.95f) - 1;
            stats.text = $"{frameCount / total:F0} FPS  ·  P95 {sortedTimes[p95] * 1000:F0} ms";
        }

        private void ShowLicense()
        {
            if (licenseOverlay)
            {
                licenseOverlay.SetActive(true);
                return;
            }
            var overlay = Rect("Asset notices", canvas.transform);
            licenseOverlay = overlay.gameObject;
            Stretch(overlay, Vector2.zero, Vector2.one, Vector2.zero, Vector2.zero);
            overlay.gameObject.AddComponent<Image>().color = Background;
            var close = BuildButton(overlay, "返回", true);
            Stretch(close.GetComponent<RectTransform>(), new Vector2(0.06f, 0.89f), new Vector2(0.28f, 0.96f), Vector2.zero, Vector2.zero);
            close.onClick.AddListener(() => licenseOverlay.SetActive(false));
            var view = Rect("License text viewport", overlay);
            Stretch(view, new Vector2(0.06f, 0.06f), new Vector2(0.94f, 0.85f), Vector2.zero, Vector2.zero);
            view.gameObject.AddComponent<RectMask2D>();
            view.gameObject.AddComponent<Image>().color = Panel;
            var content = Label(view, "扫描素材经过移动端材质和贴图适配。\n\n" + scanLicense.text + "\n\n" + fontLicense.text,
                13, Ink, TextAnchor.UpperLeft);
            Stretch(content.rectTransform, new Vector2(0, 1), Vector2.one, new Vector2(5, 0), new Vector2(-5, 0));
            content.rectTransform.pivot = new Vector2(0.5f, 1);
            var fitter = content.gameObject.AddComponent<ContentSizeFitter>();
            fitter.verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            var scroll = view.gameObject.AddComponent<ScrollRect>();
            scroll.content = content.rectTransform;
            scroll.viewport = view;
            scroll.horizontal = false;
        }

        private Text Label(Transform parent, string value, int size, Color color, TextAnchor anchor)
        {
            var label = Rect("Text", parent).gameObject.AddComponent<Text>();
            label.font = font;
            label.text = value;
            label.fontSize = size;
            label.color = color;
            label.alignment = anchor;
            label.horizontalOverflow = HorizontalWrapMode.Wrap;
            return label;
        }

        private static RectTransform Rect(string name, Transform parent)
        {
            var rect = new GameObject(name, typeof(RectTransform)).GetComponent<RectTransform>();
            rect.SetParent(parent, false);
            return rect;
        }

        private static void Stretch(RectTransform rect, Vector2 min, Vector2 max, Vector2 low, Vector2 high)
        {
            rect.anchorMin = min;
            rect.anchorMax = max;
            rect.offsetMin = low;
            rect.offsetMax = high;
        }

        private void OnDestroy()
        {
            if (portraitCamera) portraitCamera.targetTexture = null;
            if (target) ReleaseTarget(target);
        }
    }
}
