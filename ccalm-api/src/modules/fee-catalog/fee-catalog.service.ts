import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";

import { isPrismaUniqueViolation } from "../../common/prisma-errors";
import { PrismaService } from "../../prisma/prisma.service";
import { roundMoney } from "../charges/charge-calc";
import { SaveFeeCategoryDto, SaveFeeItemDto } from "./dto/fee-catalog.dto";

@Injectable()
export class FeeCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async list() {
    const rows = await this.prisma.feeCategory.findMany({
      include: {
        items: { orderBy: [{ sort: "asc" }, { id: "asc" }] },
      },
      orderBy: [{ sort: "asc" }, { id: "asc" }],
    });
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      items: c.items.map((i) => ({
        id: i.id,
        categoryId: i.categoryId,
        name: i.name,
        price: i.price,
      })),
    }));
  }

  async createCategory(dto: SaveFeeCategoryDto) {
    const last = await this.prisma.feeCategory.aggregate({
      _max: { sort: true },
    });
    try {
      return await this.prisma.feeCategory.create({
        data: { name: dto.name.trim(), sort: (last._max.sort ?? 0) + 1 },
      });
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        throw new BadRequestException("分类名称已存在");
      }
      throw error;
    }
  }

  async updateCategory(id: number, dto: SaveFeeCategoryDto) {
    await this.findCategory(id);
    try {
      return await this.prisma.feeCategory.update({
        where: { id },
        data: { name: dto.name.trim() },
      });
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        throw new BadRequestException("分类名称已存在");
      }
      throw error;
    }
  }

  async removeCategory(id: number) {
    await this.findCategory(id);
    const count = await this.prisma.feeItem.count({
      where: { categoryId: id },
    });
    if (count > 0) {
      throw new BadRequestException("请先删除该分类下的项目");
    }
    await this.prisma.feeCategory.delete({ where: { id } });
    return { ok: true };
  }

  async createItem(dto: SaveFeeItemDto) {
    await this.findCategory(dto.categoryId);
    const last = await this.prisma.feeItem.aggregate({
      where: { categoryId: dto.categoryId },
      _max: { sort: true },
    });
    try {
      return await this.prisma.feeItem.create({
        data: {
          categoryId: dto.categoryId,
          name: dto.name.trim(),
          price: roundMoney(dto.price),
          sort: (last._max.sort ?? 0) + 1,
        },
      });
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        throw new BadRequestException("该分类下已有同名项目");
      }
      throw error;
    }
  }

  async updateItem(id: number, dto: SaveFeeItemDto) {
    const existing = await this.findItem(id);
    await this.findCategory(dto.categoryId);
    const name = dto.name.trim();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.feeItem.update({
          where: { id },
          data: {
            categoryId: dto.categoryId,
            name,
            price: roundMoney(dto.price),
          },
        });
        // 名称快照随目录改名回写；单价仍用各自报价，不跟着改
        if (name !== existing.name) {
          await tx.treatmentPlanLine.updateMany({
            where: { feeItemId: id },
            data: { name },
          });
          await tx.chargeItem.updateMany({
            where: { feeItemId: id },
            data: { name },
          });
        }
        return updated;
      });
    } catch (error) {
      if (isPrismaUniqueViolation(error)) {
        throw new BadRequestException("该分类下已有同名项目");
      }
      throw error;
    }
  }

  async removeItem(id: number) {
    await this.findItem(id);
    const [planLineCount, chargeItemCount] = await Promise.all([
      this.prisma.treatmentPlanLine.count({ where: { feeItemId: id } }),
      this.prisma.chargeItem.count({ where: { feeItemId: id } }),
    ]);
    if (planLineCount > 0 || chargeItemCount > 0) {
      const parts: string[] = [];
      if (planLineCount > 0) parts.push(`治疗计划 ${planLineCount} 处`);
      if (chargeItemCount > 0) parts.push(`收费单 ${chargeItemCount} 处`);
      throw new BadRequestException(
        `仍有病历在使用该项目（${parts.join("、")}），请先改掉后再删除`,
      );
    }
    await this.prisma.feeItem.delete({ where: { id } });
    return { ok: true };
  }

  private async findCategory(id: number) {
    const category = await this.prisma.feeCategory.findUnique({
      where: { id },
    });
    if (!category) throw new NotFoundException("分类不存在");
    return category;
  }

  private async findItem(id: number) {
    const item = await this.prisma.feeItem.findUnique({ where: { id } });
    if (!item) throw new NotFoundException("收费项目不存在");
    return item;
  }
}
