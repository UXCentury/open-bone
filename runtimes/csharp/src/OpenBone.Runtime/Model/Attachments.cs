using System.Collections.Generic;
using OpenBone.Json;

namespace OpenBone
{
    public abstract class Attachment
    {
        public string Name;
        /// <summary>region, mesh, sequence, particles, text, shape, clipping, outline, boundingBox, point, path.</summary>
        public abstract string Type { get; }
        public JsonValue Json;
    }

    /// <summary>Attachments drawn as a quad around (x, y) in slot-bone space (region, sequence, text).</summary>
    public interface IQuadAttachment
    {
        double X { get; }
        double Y { get; }
        double Rotation { get; }
        double Width { get; }
        double Height { get; }
    }

    public sealed class RegionAttachment : Attachment, IQuadAttachment
    {
        public override string Type => "region";
        public string Image;
        public double X { get; set; }
        public double Y { get; set; }
        public double Rotation { get; set; }
        public double ScaleX = 1, ScaleY = 1, SkewX, SkewY;
        public double Width { get; set; }
        public double Height { get; set; }
        public string Color = "#ffffff";
    }

    public sealed class VertexWeight
    {
        public string Bone;
        public double X, Y, Weight;
    }

    public sealed class LinkedMesh
    {
        public string Mesh, Slot, Skin;
        public bool Deform;
    }

    public sealed class MeshAttachment : Attachment
    {
        public override string Type => "mesh";
        public string Image;
        public double[] Uvs = new double[0];
        public int[] Triangles = new int[0];
        public double[] Vertices = new double[0];
        public VertexWeight[][] Weights;
        public int Hull;
        public string Color = "#ffffff";
        /// <summary>
        /// Vertex colours (hex, one per vertex), multiplied with the image, <see cref="Color"/> and the slot tint; null
        /// when unset. Ignored unless there is exactly one per vertex.
        /// </summary>
        public string[] Colors;
        public LinkedMesh Linked;

        private string[] _parsedFrom;
        private float[] _parsed;

        /// <summary><see cref="Colors"/> parsed to RGBA (4 floats per vertex), cached per array.</summary>
        internal float[] ParsedColors()
        {
            if (Colors == null) return null;
            if (!ReferenceEquals(_parsedFrom, Colors))
            {
                var p = new float[Colors.Length * 4];
                for (int i = 0; i < Colors.Length; i++)
                {
                    var c = MathUtil.ParseHex(Colors[i] ?? "#ffffff");
                    for (int k = 0; k < 4; k++) p[i * 4 + k] = (float)c[k];
                }
                _parsed = p;
                _parsedFrom = Colors;
            }
            return _parsed;
        }
    }

    public sealed class ShapeAttachment : Attachment
    {
        public override string Type => "shape";
        public string Shape = "rect";
        public double X, Y, Rotation, Width, Height, Radius;
        public double[] Points;
        public string Fill = "#ffffff";
        public string Stroke;
        public double? StrokeWidth;
    }

    public sealed class BoundingBoxAttachment : Attachment
    {
        public override string Type => "boundingBox";
        /// <summary>Flat [x0,y0,...] polygon in slot-bone local space (ignored per vertex when weighted).</summary>
        public double[] Vertices = new double[0];
        /// <summary>Optional per-vertex bone influences (same layout as mesh weights), so the box bends with several bones.</summary>
        public VertexWeight[][] Weights;
        /// <summary>
        /// A bounding circle (slot-bone space) instead of the polygon: Vertices and Weights are then ignored. In the world
        /// the centre goes through the slot bone's transform and the radius is scaled by √|det| of it
        /// (<see cref="Skeleton.BoundingCircle"/>). Null for a polygon.
        /// </summary>
        public BoundingCircleData Circle;
    }

    /// <summary>A bounding box's circle: centre and radius in slot-bone space.</summary>
    public sealed class BoundingCircleData
    {
        public double X, Y, Radius;
    }

    public sealed class PointAttachment : Attachment
    {
        public override string Type => "point";
        public double X, Y, Rotation;
    }

    public sealed class ClippingAttachment : Attachment
    {
        public override string Type => "clipping";
        public double[] Vertices = new double[0];
        public string End;
        /// <summary>Draw the clipped slots only outside the outline instead of inside it.</summary>
        public bool Inverse;
    }

    /// <summary>An outline and/or glow behind the slots after it in draw order, through End (null = all of them).</summary>
    public sealed class OutlineAttachment : Attachment
    {
        public override string Type => "outline";
        /// <summary>Outline colour (multiplied with the slot colour).</summary>
        public string Color = "#000000";
        /// <summary>Thickness in slot-bone units; 0 for a glow only.</summary>
        public double Width;
        /// <summary>How far the glow reaches past the outline; 0 = none.</summary>
        public double Glow;
        /// <summary>Glow colour, or null for Color.</summary>
        public string GlowColor;
        public string End;
        /// <summary>Outline only these slots (ids), as one group; null = every slot in the range.</summary>
        public string[] Slots;
    }

    public sealed class PathAttachment : Attachment
    {
        public override string Type => "path";
        public double[] Vertices = new double[0];
        public VertexWeight[][] Weights;
        public bool Closed;
        public string Color;
    }

    public sealed class FrameRect
    {
        public double X, Y, Width, Height;
    }

    public sealed class FrameTrim
    {
        public double X, Y, SourceWidth, SourceHeight;
    }

    public sealed class SequenceFrame
    {
        public string Image;
        public FrameRect Rect;
        public FrameTrim Trim;
    }

    public sealed class SequenceAttachment : Attachment, IQuadAttachment
    {
        public override string Type => "sequence";
        public List<SequenceFrame> Frames = new List<SequenceFrame>();
        public double X { get; set; }
        public double Y { get; set; }
        public double Rotation { get; set; }
        public double ScaleX = 1, ScaleY = 1, SkewX, SkewY;
        public double Width { get; set; }
        public double Height { get; set; }
        public string Color = "#ffffff";
        public double Fps, Offset;
        public string Mode = "loop";
        public string Input;
    }

    public sealed class ParticleBurst
    {
        public double Time, Count;
    }

    public sealed class ColorStop
    {
        public double T;
        public string Color;
    }

    public sealed class ParticlesAttachment : Attachment
    {
        public override string Type => "particles";
        public bool Emitting, Loop, Prewarm;
        public double Rate, MaxParticles, Duration;
        public List<ParticleBurst> Bursts = new List<ParticleBurst>();
        public string Shape, Space, Blend, Look, Image;
        public double X, Y, Rotation, Angle, Radius, Width, Height;
        public double[] Lifetime, Speed, StartSize, EndSize, StartRotation, EndRotation, AngularVelocity;
        public double Gravity, Drag, Stretch, Seed;
        public List<ColorStop> Colors = new List<ColorStop>();
    }

    public sealed class TextAttachment : Attachment, IQuadAttachment
    {
        public override string Type => "text";
        public string Text = "";
        public double X { get; set; }
        public double Y { get; set; }
        public double Rotation { get; set; }
        public double Width { get; set; }
        public double Height { get; set; }
        public string Font = "sans-serif";
        public double Size = 16, Weight = 400;
        public string Color = "#ffffff";
        public string Align = "center";
        public string Outline;
        public double? OutlineWidth;
    }

    /// <summary>An attachment type this runtime doesn't know (kept, never drawn).</summary>
    public sealed class UnknownAttachment : Attachment
    {
        public string TypeName;
        public override string Type => TypeName;
    }
}
