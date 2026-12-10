using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.SceneManagement;

namespace Daleme.Editor
{
    public static class NativeBuild
    {
        private const string Scan = "Assets/Scan/";
        private const string ScenePath = "Assets/Portrait.unity";
        private const string SkinPath = "Assets/Scan/Skin.mat";

        public static void Android()
        {
            ConfigureApp();
            PlayerSettings.SetApplicationIdentifier(NamedBuildTarget.Android, "com.daleme.portrait");
            PlayerSettings.SetScriptingBackend(NamedBuildTarget.Android, ScriptingImplementation.IL2CPP);
            PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
            PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel26;
            PlayerSettings.Android.targetSdkVersion = (AndroidSdkVersions)35;
            PlayerSettings.Android.bundleVersionCode = 1;
            PlayerSettings.Android.useCustomKeystore = false;
            PlayerSettings.Android.forceInternetPermission = false;
            PlayerSettings.Android.forceSDCardPermission = false;
            PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.Android, false);
            PlayerSettings.SetGraphicsAPIs(BuildTarget.Android, new[] { GraphicsDeviceType.OpenGLES3 });
            EditorUserBuildSettings.buildAppBundle = false;
            EditorUserBuildSettings.androidBuildSubtarget = MobileTextureSubtarget.ETC2;
            Build(BuildTarget.Android, "Builds/Daleme-Portrait-Android.apk");
        }

        public static void WindowsReview()
        {
            ConfigureApp();
            Build(BuildTarget.StandaloneWindows64, "Builds/Review/Daleme-Portrait.exe");
        }

        private static void ConfigureApp()
        {
            PlayerSettings.companyName = "Daleme";
            PlayerSettings.productName = "搭了么 · 真人预览";
            PlayerSettings.bundleVersion = "0.1.0";
            PlayerSettings.defaultInterfaceOrientation = UIOrientation.Portrait;
            PlayerSettings.colorSpace = ColorSpace.Linear;
            PlayerSettings.runInBackground = false;
            PlayerSettings.defaultScreenWidth = 440;
            PlayerSettings.defaultScreenHeight = 900;
            PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
            PlayerSettings.usePlayerLog = true;
        }

        private static void Build(BuildTarget target, string relativeOutput)
        {
            PrepareScene();
            var output = Path.GetFullPath(Path.Combine(Application.dataPath, "..", relativeOutput));
            Directory.CreateDirectory(Path.GetDirectoryName(output));
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = new[] { ScenePath },
                locationPathName = output,
                target = target,
                options = BuildOptions.None,
            });
            if (report.summary.result != BuildResult.Succeeded)
                throw new BuildFailedException($"Daleme build failed with {report.summary.totalErrors} errors.");
            Debug.Log($"DALEME_BUILD {target} {report.summary.totalSize} bytes {output}");
        }

        private static T Require<T>(string path) where T : UnityEngine.Object
        {
            return AssetDatabase.LoadAssetAtPath<T>(path) ??
                throw new BuildFailedException($"Missing native asset: {path}");
        }

        private static Texture2D PrepareTexture(string path, bool bump)
        {
            if (!(AssetImporter.GetAtPath(path) is TextureImporter importer))
                throw new BuildFailedException($"Missing texture source: {path}");
            importer.textureType = bump ? TextureImporterType.NormalMap : TextureImporterType.Default;
            importer.sRGBTexture = !bump;
            importer.maxTextureSize = 2048;
            importer.mipmapEnabled = true;
            importer.anisoLevel = 4;
            importer.textureCompression = TextureImporterCompression.CompressedHQ;
            if (bump)
            {
                importer.convertToNormalmap = true;
                importer.heightmapScale = 0.20f;
                importer.normalmapFilter = TextureImporterNormalFilter.Sobel;
            }
            importer.SaveAndReimport();
            return Require<Texture2D>(path);
        }

        private static void PrepareScene()
        {
            var diffuse = PrepareTexture(Scan + "lambertian.jpg", false);
            var normal = PrepareTexture(Scan + "bump-lowRes.png", true);
            if (AssetImporter.GetAtPath(Scan + "Head.fbx") is ModelImporter model)
            {
                model.materialImportMode = ModelImporterMaterialImportMode.None;
                model.importAnimation = false;
                model.importCameras = false;
                model.importLights = false;
                model.SaveAndReimport();
            }
            var head = Require<GameObject>(Scan + "Head.fbx");
            if (head.GetComponentsInChildren<Renderer>(true).Length == 0)
                throw new BuildFailedException("The scanned head did not import with renderable geometry.");
            var shader = Require<Shader>("Assets/ScanSkin.shader");
            var skin = AssetDatabase.LoadAssetAtPath<Material>(SkinPath);
            if (!skin)
            {
                skin = new Material(shader);
                AssetDatabase.CreateAsset(skin, SkinPath);
            }
            skin.SetTexture("_MainTex", diffuse);
            skin.SetTexture("_BumpMap", normal);
            EditorUtility.SetDirty(skin);

            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            var app = new GameObject("Daleme native portrait").AddComponent<ScanViewer>();
            app.SetAssets(head, skin, Require<Font>(Scan + "NotoSansSC-Core.ttf"),
                Require<TextAsset>(Scan + "Scan-License.txt"), Require<TextAsset>(Scan + "NotoSansSC-OFL.txt"));
            EditorSceneManager.SaveScene(scene, ScenePath);
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
            AssetDatabase.SaveAssets();
        }
    }
}
