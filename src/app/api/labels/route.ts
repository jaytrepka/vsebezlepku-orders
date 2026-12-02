import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// Helper to normalize product name for matching (removes " - Pomozte neplýtvat" suffix)
function normalizeProductName(name: string): string {
  return name.replace(/\s*-\s*Pomozte nepl[ýy]tvat\s*$/i, "").trim();
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const language = searchParams.get("language") || "cs";

    const labels = await prisma.productLabel.findMany({
      where: { language },
      orderBy: { productName: "asc" },
    });

    return NextResponse.json(labels);
  } catch (error) {
    console.error("Labels fetch error:", error);
    return NextResponse.json(
      { error: "Failed to fetch labels" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const data = await request.json();
    const language = data.language || "cs";

    const label = await prisma.productLabel.upsert({
      where: { 
        productName_language: {
          productName: data.productName,
          language: language,
        }
      },
      update: {
        nazev: data.nazev,
        slozeni: data.slozeni,
        nutricniHodnoty: data.nutricniHodnoty,
        skladovani: data.skladovani || null,
        vyrobce: data.vyrobce,
      },
      create: {
        productName: data.productName,
        language: language,
        nazev: data.nazev,
        slozeni: data.slozeni,
        nutricniHodnoty: data.nutricniHodnoty,
        skladovani: data.skladovani || null,
        vyrobce: data.vyrobce,
        verified: data.verified ?? false,
        hasFactoryLabel: data.hasFactoryLabel ?? false,
      },
    });

    // Only link labels to OrderItems for the default language (cs)
    if (language === "cs") {
      const normalizedName = normalizeProductName(data.productName);

      // 1. Exact match
      await prisma.orderItem.updateMany({
        where: { productName: data.productName },
        data: { labelId: label.id },
      });

      // 1b. Allegro order items (label printing in "Allegro objednávky" tab)
      await prisma.allegroOrderItem.updateMany({
        where: { labelId: null, OR: [{ productName: data.productName }, { productName: normalizedName }] },
        data: { labelId: label.id },
      });

      // 2. ProductCode match if short code
      if (data.productName.length <= 10) {
        await prisma.orderItem.updateMany({
          where: { productCode: data.productName },
          data: { labelId: label.id },
        });
      }

      // 3. Contains / prefix match for unlinked items
      if (normalizedName.length > 10) {
        const itemsToLink = await prisma.orderItem.findMany({
          where: {
            labelId: null,
            productName: { contains: normalizedName },
          },
        });
        
        for (const item of itemsToLink) {
          await prisma.orderItem.update({
            where: { id: item.id },
            data: { labelId: label.id },
          });
        }
      }
    }

    return NextResponse.json(label);
  } catch (error) {
    console.error("Label save error:", error);
    return NextResponse.json(
      { error: "Failed to save label" },
      { status: 500 }
    );
  }
}

// DELETE - Delete a label by ID
export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ error: "Label ID required" }, { status: 400 });
    }

    await prisma.productLabel.delete({ where: { id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Label delete error:", error);
    return NextResponse.json({ error: "Failed to delete label" }, { status: 500 });
  }
}

// PATCH - Update verified status or hasFactoryLabel for a label
export async function PATCH(request: NextRequest) {
  try {
    const data = await request.json();
    const { id, verified, hasFactoryLabel } = data;

    if (!id) {
      return NextResponse.json(
        { error: "Label ID is required" },
        { status: 400 }
      );
    }

    const updateData: { verified?: boolean; hasFactoryLabel?: boolean } = {};
    if (verified !== undefined) updateData.verified = verified;
    if (hasFactoryLabel !== undefined) updateData.hasFactoryLabel = hasFactoryLabel;

    const label = await prisma.productLabel.update({
      where: { id },
      data: updateData,
    });

    return NextResponse.json(label);
  } catch (error) {
    console.error("Label update error:", error);
    return NextResponse.json(
      { error: "Failed to update label" },
      { status: 500 }
    );
  }
}
