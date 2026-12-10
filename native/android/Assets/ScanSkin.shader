Shader "Daleme/ScanSkin"
{
    Properties
    {
        _MainTex ("Scan albedo", 2D) = "white" {}
        _BumpMap ("Detail normal", 2D) = "bump" {}
        _BumpScale ("Normal strength", Range(0, 1)) = 0.50
        _Smoothness ("Skin smoothness", Range(0, 1)) = 0.33
        _Diffusion ("Diffuse scattering", Range(0, 0.5)) = 0.24
    }
    SubShader
    {
        Tags { "RenderType"="Opaque" "Queue"="Geometry" }
        LOD 250
        CGPROGRAM
        #pragma target 3.0
        #pragma surface surf ScanSkin fullforwardshadows addshadow exclude_path:deferred
        #include "UnityPBSLighting.cginc"

        sampler2D _MainTex;
        sampler2D _BumpMap;
        half _BumpScale;
        half _Smoothness;
        half _Diffusion;

        struct Input
        {
            float2 uv_MainTex;
            float2 uv_BumpMap;
        };

        inline half4 LightingScanSkin(SurfaceOutputStandardSpecular surface, half3 viewDir, UnityGI gi)
        {
            half4 shaded = LightingStandardSpecular(surface, viewDir, gi);
            half direction = dot(surface.Normal, gi.light.dir);
            half fringe = saturate((direction + 0.3h) / 1.3h) - saturate(direction);
            shaded.rgb += surface.Albedo * gi.light.color * fringe * half3(1.0h, 0.48h, 0.29h) * _Diffusion;
            return shaded;
        }

        inline void LightingScanSkin_GI(SurfaceOutputStandardSpecular surface, UnityGIInput data, inout UnityGI gi)
        {
            LightingStandardSpecular_GI(surface, data, gi);
        }

        void surf(Input input, inout SurfaceOutputStandardSpecular surface)
        {
            surface.Albedo = tex2D(_MainTex, input.uv_MainTex).rgb;
            surface.Normal = UnpackScaleNormal(tex2D(_BumpMap, input.uv_BumpMap), _BumpScale);
            surface.Specular = 0.032h;
            surface.Smoothness = _Smoothness;
            surface.Occlusion = 1.0h;
            surface.Alpha = 1.0h;
        }
        ENDCG
    }
    FallBack "Standard (Specular setup)"
}
