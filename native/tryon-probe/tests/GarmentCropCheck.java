package cn.daleme.tryonprobe;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.File;
import javax.imageio.ImageIO;

public final class GarmentCropCheck {
    private static final int WIDTH = 140;
    private static final int HEIGHT = 280;

    public static void main(String[] args) throws Exception {
        BufferedImage first = ImageIO.read(new File(args[0]));
        BufferedImage second = ImageIO.read(new File(args[1]));
        checkPhoto(first, 0, 74, WIDTH, 131);
        checkPhoto(second, 9, 68, 122, 143);

        BufferedImage blank = frame();
        Graphics2D section = blank.createGraphics();
        section.setColor(Color.GRAY);
        section.fillRect(0, 74, WIDTH, 131);
        section.dispose();
        if (crop(blank) != null) throw new AssertionError("A blank panel is not a garment photo");

        BufferedImage thumbnail = frame();
        Graphics2D small = thumbnail.createGraphics();
        small.drawImage(first, 43, 67, 54, 62, null);
        small.dispose();
        if (crop(thumbnail) != null) throw new AssertionError("A small thumbnail needs manual selection");
        System.out.println("Garment crop checked with two photos, a blank panel, and a small thumbnail.");
    }

    private static void checkPhoto(BufferedImage photo, int x, int y, int width, int height) {
        BufferedImage viewer = frame();
        Graphics2D graphics = viewer.createGraphics();
        graphics.drawImage(photo, x, y, width, height, null);
        graphics.setColor(Color.WHITE);
        graphics.drawString("1 / 2", 12, 21);
        graphics.drawString("Select colour", 11, 260);
        graphics.dispose();
        int[] found = crop(viewer);
        int[] expected = { x, y, x + width, y + height };
        if (found == null) throw new AssertionError("Expected a bounded photo on a dark background");
        for (int side = 0; side < expected.length; side++) {
            if (Math.abs(expected[side] - found[side]) > 2) {
                throw new AssertionError("Crop edge " + side + " expected " + expected[side] + " but was " + found[side]);
            }
        }
    }

    private static int[] crop(BufferedImage source) {
        return GarmentCrop.find(source.getRGB(0, 0, WIDTH, HEIGHT, null, 0, WIDTH), WIDTH, HEIGHT);
    }

    private static BufferedImage frame() {
        BufferedImage viewer = new BufferedImage(WIDTH, HEIGHT, BufferedImage.TYPE_INT_RGB);
        Graphics2D background = viewer.createGraphics();
        background.setColor(new Color(17, 17, 19));
        background.fillRect(0, 0, WIDTH, HEIGHT);
        background.dispose();
        return viewer;
    }
}
