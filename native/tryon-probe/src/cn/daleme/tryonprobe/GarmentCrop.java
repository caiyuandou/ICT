package cn.daleme.tryonprobe;

/** Finds a wide, visibly bounded photo in a full-screen product gallery. */
final class GarmentCrop {
    private static final int BACKGROUND_DISTANCE = 34;

    private GarmentCrop() { }

    static int[] find(int[] pixels, int width, int height) {
        if (width < 32 || height < 48) return null;
        int band = Math.max(2, height / 10);
        int topBackground = background(pixels, width, 0, band);
        int bottomBackground = background(pixels, width, height - band, height);
        if (distance(topBackground, bottomBackground) > 24) return null;

        boolean[] photoRows = new boolean[height];
        int quarter = width / 4;
        for (int y = 0; y < height; y++) {
            // A black coat may match the viewer background. The photo's two margins still delimit the row.
            photoRows[y] = rowCoverage(pixels, width, y, 0, width, topBackground) >= .56
                || (rowCoverage(pixels, width, y, 0, quarter, topBackground) >= .26
                    && rowCoverage(pixels, width, y, width - quarter, width, topBackground) >= .26);
        }
        int[] rows = longestRun(photoRows, Math.max(1, height / 70));
        if (rows == null || rows[0] < band / 2 || height - rows[1] < band / 2) return null;
        int photoHeight = rows[1] - rows[0];
        if (photoHeight < width * .55 || photoHeight > width * 1.65) return null;

        boolean[] photoColumns = new boolean[width];
        int rim = Math.max(2, photoHeight / 10);
        for (int x = 0; x < width; x++) {
            int upper = 0;
            int lower = 0;
            for (int offset = 0; offset < rim; offset++) {
                if (distance(pixels[(rows[0] + offset) * width + x], topBackground) >= BACKGROUND_DISTANCE) upper++;
                if (distance(pixels[(rows[1] - 1 - offset) * width + x], topBackground) >= BACKGROUND_DISTANCE) lower++;
            }
            photoColumns[x] = Math.max(upper, lower) >= rim * .64;
        }
        int[] columns = longestRun(photoColumns, Math.max(1, width / 32));
        if (columns == null || columns[1] - columns[0] < width * .68) return null;

        int edge = Math.min(4, band / 2);
        if (!hasBorder(pixels, width, columns, rows[0] - edge, rows[0], topBackground, false)
                || !hasBorder(pixels, width, columns, rows[0], rows[0] + edge, topBackground, true)
                || !hasBorder(pixels, width, columns, rows[1] - edge, rows[1], topBackground, true)
                || !hasBorder(pixels, width, columns, rows[1], rows[1] + edge, topBackground, false)
                || !hasImageDetail(pixels, width, columns, rows)) return null;
        return new int[] { columns[0], rows[0], columns[1], rows[1] };
    }

    private static int background(int[] pixels, int width, int start, int end) {
        int[] red = new int[256];
        int[] green = new int[256];
        int[] blue = new int[256];
        for (int y = start; y < end; y++) {
            for (int x = 0; x < width; x++) {
                int color = pixels[y * width + x];
                red[(color >> 16) & 255]++;
                green[(color >> 8) & 255]++;
                blue[color & 255]++;
            }
        }
        int middle = width * (end - start) / 2;
        return (quantile(red, middle) << 16) | (quantile(green, middle) << 8) | quantile(blue, middle);
    }

    private static int quantile(int[] bins, int sample) {
        for (int index = 0; index < bins.length; index++) {
            sample -= bins[index];
            if (sample < 0) return index;
        }
        return bins.length - 1;
    }

    private static int distance(int a, int b) {
        int red = Math.abs(((a >> 16) & 255) - ((b >> 16) & 255));
        int green = Math.abs(((a >> 8) & 255) - ((b >> 8) & 255));
        int blue = Math.abs((a & 255) - (b & 255));
        return Math.max(red, Math.max(green, blue));
    }

    private static double rowCoverage(int[] pixels, int width, int y, int left, int right, int background) {
        int changed = 0;
        for (int x = left; x < right; x++) {
            if (distance(pixels[y * width + x], background) >= BACKGROUND_DISTANCE) changed++;
        }
        return changed / (double) (right - left);
    }

    private static boolean hasBorder(int[] pixels, int width, int[] columns, int start, int end, int background, boolean inside) {
        double coverage = 0;
        for (int y = start; y < end; y++) {
            coverage += rowCoverage(pixels, width, y, columns[0], columns[1], background);
        }
        coverage /= end - start;
        return inside ? coverage >= .72 : coverage <= .24;
    }

    private static int[] longestRun(boolean[] active, int maxGap) {
        int start = -1;
        int last = -1;
        int bestStart = 0;
        int bestEnd = 0;
        for (int index = 0; index < active.length; index++) {
            if (!active[index]) continue;
            if (start < 0 || index - last > maxGap + 1) start = index;
            last = index;
            if (index - start + 1 > bestEnd - bestStart) {
                bestStart = start;
                bestEnd = index + 1;
            }
        }
        return bestEnd == 0 ? null : new int[] { bestStart, bestEnd };
    }

    private static boolean hasImageDetail(int[] pixels, int width, int[] columns, int[] rows) {
        int[] light = new int[256];
        for (int y = rows[0]; y < rows[1]; y++) {
            for (int x = columns[0]; x < columns[1]; x++) {
                int color = pixels[y * width + x];
                int luminance = (((color >> 16) & 255) * 3 + ((color >> 8) & 255) * 6 + (color & 255)) / 10;
                light[luminance]++;
            }
        }
        int count = (columns[1] - columns[0]) * (rows[1] - rows[0]);
        return quantile(light, count * 9 / 10) - quantile(light, count / 10) >= 20;
    }
}
